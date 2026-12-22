// Test helper: the API is closed to anonymous callers, so checks sign in once per process and share the cookie.
// The test server needs BOOTSTRAP_TOKEN=test-bootstrap-token (creates the owner on first run).
const PW = 'correct horse battery staple';
let cookies;
export async function signIn(ctx, base = process.env.BASE_URL ?? 'http://localhost:3111') {
  if (!cookies) {
    const token = process.env.BOOTSTRAP_TOKEN ?? 'test-bootstrap-token';
    await ctx.request.post(`${base}/api/auth/setup`, { data: { setupToken: token, email: 'owner@example.com', name: 'Олег', password: PW } }); // 403 once an owner exists: fine
    const r = await ctx.request.post(`${base}/api/auth/login`, { data: { email: 'owner@example.com', password: PW } });
    if (!r.ok()) throw new Error(`test sign-in failed: ${r.status()}`);
    cookies = await ctx.cookies();
  } else await ctx.addCookies(cookies);
  return ctx;
}
