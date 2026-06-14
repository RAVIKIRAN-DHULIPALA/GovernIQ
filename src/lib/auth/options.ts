/**
 * NextAuth configuration: Azure AD (Microsoft login) + local credentials.
 * JWT sessions (no database). Role and user id are embedded in the token.
 */
import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import AzureADProvider from "next-auth/providers/azure-ad";
import { getUserStore } from "./users";

export function azureAdConfigured(): boolean {
  return Boolean(
    process.env.AZURE_AD_CLIENT_ID &&
      process.env.AZURE_AD_CLIENT_SECRET &&
      process.env.AZURE_AD_TENANT_ID
  );
}

function buildProviders() {
  const providers: NextAuthOptions["providers"] = [
    CredentialsProvider({
      id: "credentials",
      name: "Username and password",
      credentials: {
        username: { label: "Username", type: "text" },
        password: { label: "Password", type: "password" }
      },
      async authorize(credentials) {
        if (!credentials?.username || !credentials.password) return null;
        const user = await getUserStore().verifyCredentials(
          credentials.username,
          credentials.password
        );
        if (!user) return null;
        return {
          id: user.id,
          name: user.name,
          email: user.email ?? `${user.username}@local`,
          role: user.role
        } as any;
      }
    })
  ];
  if (azureAdConfigured()) {
    providers.push(
      AzureADProvider({
        clientId: process.env.AZURE_AD_CLIENT_ID!,
        clientSecret: process.env.AZURE_AD_CLIENT_SECRET!,
        tenantId: process.env.AZURE_AD_TENANT_ID!
      })
    );
  }
  return providers;
}

export const authOptions: NextAuthOptions = {
  providers: buildProviders(),
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 }, // 8h sessions
  pages: { signIn: "/login" },
  callbacks: {
    async jwt({ token, user, account, profile }) {
      // First sign-in
      if (account?.provider === "azure-ad") {
        const oid =
          (profile as any)?.oid ?? (profile as any)?.sub ?? token.sub ?? "";
        try {
          const record = await getUserStore().ensureExternalUser({
            oid,
            email: (profile as any)?.email ?? token.email ?? undefined,
            name: (profile as any)?.name ?? token.name ?? undefined
          });
          token.uid = record.id;
          token.role = record.role;
          token.disabled = record.disabled;
        } catch {
          // User store outage must not break Microsoft sign-in entirely:
          // grant least privilege for this session.
          token.uid = oid;
          token.role = "member";
        }
      } else if (user) {
        token.uid = (user as any).id;
        token.role = (user as any).role ?? "member";
      }
      return token;
    },
    async session({ session, token }) {
      (session as any).user.id = token.uid;
      (session as any).user.role = token.role ?? "member";
      return session;
    }
  }
};
