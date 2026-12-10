#!/usr/bin/env python3
"""Read-only pre-push guard against accidental Notes/project loss.

This is intentionally an opt-in check. It never edits files or performs network
requests. Provide a trusted previous source ZIP using --compare-zip to verify
that a replacement tree hasn't omitted content from that backup.
"""
from __future__ import annotations
import argparse
import json
from pathlib import Path
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
CATEGORIES = ('content/notes/', 'content/projects/', 'content/site.json')


def content_paths(names):
    """Extract content file names from a project ZIP or plain repo paths."""
    result = set()
    for raw in names:
        p = raw.replace('\\', '/')
        for prefix in CATEGORIES:
            idx = p.find(prefix)
            if idx >= 0:
                normalized = p[idx:]
                if normalized.endswith('.json') and not normalized.endswith('/'):
                    result.add(normalized)
                break
    return result


def compare_zip(root: Path, archive: Path):
    with zipfile.ZipFile(archive) as z:
        original = content_paths(z.namelist())
    current = content_paths(str(p.relative_to(root)) for p in (root/'content').rglob('*.json'))
    missing = sorted(original - current)
    return missing, len(original), len(current)


def git_deletions(root: Path, base_ref: str | None = None):
    """Detect uncommitted or already committed content/media deletions.

    Rename detection is disabled so changed content file names are reviewed
    rather than silently overlooked by this safety check.
    """
    import re
    if base_ref is not None:
        if not re.fullmatch(r'[A-Za-z0-9_./^~+-]{1,160}', base_ref) or base_ref.startswith('-'):
            return [], 'Invalid baseline revision for content check.'
        refs = [base_ref, 'HEAD']
    else:
        refs = ['HEAD']
    proc = subprocess.run(['git','-C',str(root),'-c','diff.renames=false',
                           'diff',*refs,'--name-status','-z','--','content/','media/'],
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    if proc.returncode: return [], 'Git content comparison unavailable: '+proc.stderr.decode('utf-8','replace').strip()
    entries = proc.stdout.decode('utf-8','replace').split('\0')
    missing = []
    i=0
    while i+1<len(entries):
        status,path = entries[i],entries[i+1]
        if status.startswith('D'):
            missing.append(path)
        i+=3 if status.startswith(('R','C')) else 2
    return missing, ''


def approved_content_deletions(root: Path):
    import re
    # V42_INTENTIONAL_DELETION_APPROVAL_V1
    # A versioned, exact-path acknowledgement. Wildcards and directory approvals
    # are forbidden; all unlisted deletions remain blocked.
    approval_file = root / 'scripts/approved_content_deletions.json'
    if not approval_file.exists():
        return set(), []
    try:
        data = json.loads(approval_file.read_text(encoding='utf-8'))
        if not isinstance(data, dict) or set(data) != {'approved'} or not isinstance(data['approved'], list):
            raise ValueError('expected an object with only an approved list')
        approved = set()
        for path in data['approved']:
            if (not isinstance(path, str)
                or not re.fullmatch(r'content/(?:notes|projects)/[A-Za-z0-9][A-Za-z0-9._-]*\.json', path)
                or '..' in path.split('/')[-1]
                or '*' in path):
                raise ValueError('invalid exact content path in approved list')
            if path in approved:
                raise ValueError('duplicate approved content path')
            approved.add(path)
        return approved, []
    except (OSError, ValueError, UnicodeError) as exc:
        # Fail closed on a malformed approval file; never disable the guard.
        return set(), ['Invalid deletion-approval manifest: '+str(exc)]


def inspect(root: Path, archive: Path | None = None, base_ref: str | None = None):
    errors=[]
    # Schema validation is content-driven: zero Notes is valid on a new site,
    # and publishing/renaming/adding Notes never changes the expected count.
    if __package__:
        from scripts.validate_content import validate_content
    else:
        from validate_content import validate_content
    issues, project_count, note_count = validate_content(root)
    errors.extend(issues)
    removed,message=git_deletions(root,base_ref)
    if message: errors.append(message)
    approved, approval_issues = approved_content_deletions(root)
    errors.extend(approval_issues)
    unapproved = [path for path in removed if path not in approved]
    if unapproved:
        errors.append('Tracked content/media deletions (review individually): '+', '.join(unapproved))
    if archive:
        missing,previous,current=compare_zip(root,archive)
        if missing: errors.append(f'{len(missing)} files absent compared with {archive.name}: '+', '.join(missing))
    return errors, project_count, note_count


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--compare-zip', type=Path, help='Optional trusted previous source ZIP')
    parser.add_argument('--base-ref', help='Compare already committed deletions from this Git revision to HEAD (for CI)')
    args=parser.parse_args()
    errors,projects,notes=inspect(ROOT,args.compare_zip,args.base_ref)
    print(f'Content guard: {projects} projects, {notes} Notes; deletions/JSON problems: {len(errors)}')
    for err in errors: print('ERROR:',err)
    if errors:
        print('No files were changed. Confirm that deletions are intentional before pushing.')
    return bool(errors)

if __name__ == '__main__': sys.exit(main())
