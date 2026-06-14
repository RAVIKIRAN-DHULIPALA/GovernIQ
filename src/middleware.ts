/**
 * Session middleware — protects all pages and APIs except the public set.
 * Route handlers additionally enforce roles (defence in depth).
 */
export { default } from "next-auth/middleware";

export const config = {
  matcher: [
    /*
     * Protect everything except:
     *  - /login (sign-in page)
     *  - /api/auth/* (NextAuth flows)
     *  - /api/health (monitoring probe)
     *  - Next.js internals and static assets
     */
    "/((?!login|api/auth|api/health|_next/static|_next/image|favicon.ico).*)"
  ]
};
