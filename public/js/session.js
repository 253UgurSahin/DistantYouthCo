export const session = { user: null, needsSetup: false, version: '', uploadChunk: 0, biepbopUrl: '' };

/** Reads the server's session again (after signing in, or after the settings changed). */
export async function refreshSession(api) {
  const s = await api('/session');
  session.user = s.user;
  session.needsSetup = s.needsSetup;
  session.version = s.version || '';
  session.uploadChunk = s.upload_chunk || 0; // set by a server with a small upload limit
  session.biepbopUrl = s.biepbop_url || ''; // admin only: where "Video maken in BiepBop" opens it
}
export const isAdmin = () => session.user?.role === 'admin';
