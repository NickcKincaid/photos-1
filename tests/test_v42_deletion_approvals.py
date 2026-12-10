"""Regression coverage for explicit, exact-path content deletion approvals."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from scripts.check_content_integrity import inspect

class IntentionalDeletionApprovalTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root=Path(temp.name)
        (self.root/'content/notes').mkdir(parents=True)
        (self.root/'content/projects').mkdir(parents=True)
        (self.root/'scripts').mkdir(parents=True)
        (self.root/'content/site.json').write_text('{"name":"Example Photographer"}',encoding='utf-8')
        self.notes=('note-7a0ad062.json','other-note.json')
        for name in self.notes:
            (self.root/'content/notes'/name).write_text('{"title":"Test","body":"Text","published":false}',encoding='utf-8')
        self.git('init','-b','main')
        self.git('config','user.name','Test')
        self.git('config','user.email','test@example.com')
        self.git('add','content')
        self.git('commit','-m','Initial')
        for name in self.notes:
            (self.root/'content/notes'/name).unlink()
        self.git('add','-u')
        self.git('commit','-m','Delete both notes')
    def git(self,*args):
        subprocess.run(['git','-C',str(self.root),*args],check=True,capture_output=True)
    def approvals(self, entries):
        (self.root/'scripts/approved_content_deletions.json').write_text(json.dumps({'approved':entries}),encoding='utf-8')
    def test_explicitly_approved_note_does_not_fail_guard(self):
        self.approvals(['content/notes/note-7a0ad062.json'])
        errors,*_=inspect(self.root,base_ref='HEAD^')
        self.assertFalse(any('note-7a0ad062.json' in err for err in errors),errors)
        self.assertTrue(any('other-note.json' in err for err in errors),errors)
    def test_another_note_deletion_remains_blocked(self):
        errors,*_=inspect(self.root,base_ref='HEAD^')
        self.assertTrue(any('note-7a0ad062.json' in err for err in errors))
        self.assertTrue(any('other-note.json' in err for err in errors))
    def test_malformed_approvals_fail_closed(self):
        self.approvals(['content/notes/*'])
        errors,*_=inspect(self.root,base_ref='HEAD^')
        self.assertTrue(any('Invalid deletion-approval manifest' in err for err in errors),errors)
        self.assertTrue(any('note-7a0ad062.json' in err for err in errors),errors)
    def test_no_other_errors_when_only_approved_file_removed(self):
        self.approvals(['content/notes/note-7a0ad062.json'])
        (self.root/'content/notes/other-note.json').write_text('{"title":"Test","body":"Text","published":false}',encoding='utf-8')
        self.git('add','content')
        self.git('commit','-m','Restore other note')
        errors,*_=inspect(self.root,base_ref='HEAD~2')
        self.assertEqual(errors,[])

if __name__=='__main__': unittest.main()
