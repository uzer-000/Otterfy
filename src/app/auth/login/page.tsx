import { getConfiguredOAuthProviders } from '@/lib/auth';
import LoginClient from './LoginClient';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  const configuredOAuth = getConfiguredOAuthProviders();

  return <LoginClient configuredOAuth={configuredOAuth} initialError={params?.error} />;
}
