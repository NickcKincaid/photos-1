import { oauthOrigin, configured, redirect } from '../../../admin-lib/session.js';
export function onRequestGet(context) {
  if (!configured(context.env)) return new Response('Admin setup incomplete. See docs/ADMIN_SETUP.md.',{status:503,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
  const origin = oauthOrigin(context.env);
  // Sessions and OAuth state cookies must be created on the canonical hostname.
  if (new URL(context.request.url).origin !== origin) return redirect(origin + '/api/auth/login');
  const nonce=new Uint8Array(24);crypto.getRandomValues(nonce);
  const state=Array.from(nonce,x=>x.toString(16).padStart(2,'0')).join('');
  const query=new URLSearchParams({client_id:context.env.GITHUB_OAUTH_CLIENT_ID,redirect_uri:origin+'/api/auth/callback',scope:'read:user',state});
  const url='https://github.com/login/oauth/authorize?'+query;
  return redirect(url,[`photo_oauth_state=${state}; Path=/api/auth/; Max-Age=600; HttpOnly; Secure; SameSite=Lax`]);
}
