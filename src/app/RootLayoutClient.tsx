'use client';

import { ThemeProvider } from 'next-themes';
import NextTopLoader from 'nextjs-toploader';
import AuthProvider from '@/providers/AuthProvider';
import AlertsContainer from '@/components/AlertsContainer';
import AuthInitializingProvider from '@/components/AuthInitializing';
import { getSafeNext, isLoginRootPath, isPublicPath } from '@/lib/publicRoutes';
import { isOnboardingIncomplete, ONBOARDING_PATH, skipsForcedOnboarding } from '@/lib/onboardingSteps';
import { useEffect } from 'react';
import { useAuthStore } from '@/store/authStore';
import { useRouter } from 'nextjs-toploader/app';
import { usePathname } from 'next/navigation';

/** Top-level app routes that use the authenticated shell (same as former /hedgium/*). */
const APP_SHELL_PATH_PREFIXES = [
  '/home',
  '/positions',
  '/reports',
  '/builder',
  '/alerts',
  '/settings',
  '/add-broker',
  '/admin-access',
] as const;

function isAppShellPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return APP_SHELL_PATH_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

export default function RootLayoutClient({
  children,
}: {
  children: React.ReactNode;
}) {
  const { accessToken, isInitializing, user } = useAuthStore();
  const router = useRouter();
  const pathname = usePathname();
  const requireAuth = !isPublicPath(pathname);
  const deferLoginFormUntilAuthReady = isLoginRootPath(pathname);

  useEffect(() => {
    if (!isInitializing && accessToken) {
      // Invoice links are public. A session must not bounce them into the app.
      if (pathname === '/pay' || pathname?.startsWith('/pay/')) {
        return;
      }

      if (user?.is_demo) {
        if (isLoginRootPath(pathname) || pathname?.startsWith('/onboarding')) {
          router.push('/home');
        }
        return;
      }

      const isTraderTerminal =
        pathname === '/trader' || Boolean(pathname?.startsWith('/trader/'));
      const isTraderRole = user?.role === 'trader';

      if (skipsForcedOnboarding(user)) {
        if (!isTraderRole && pathname?.startsWith('/onboarding')) {
          router.push('/home');
        }
      } else if (user?.kyc_skipped) {
        const legalPending = user.onboarding?.pending?.some((p) =>
          ["email_verified", "terms", "fees", "mandate"].includes(p)
        );
        if (!legalPending) {
          const inAppShell = isAppShellPath(pathname);
          const isSimulation = pathname?.startsWith('/simulation');
          const isAdmin = pathname?.startsWith('/admin') || pathname?.startsWith('/myadmin');
          // Traders with kyc_skipped must keep /trader; do not bounce them to /home.
          if (!inAppShell && !isSimulation && !isAdmin && !isTraderTerminal) {
            router.push(isTraderRole ? '/trader' : '/home');
          }
          return;
        }
      }

      // Trader accounts use /trader, not the client onboarding / home shell.
      if (isTraderRole) {
        if (isLoginRootPath(pathname) || pathname?.startsWith('/onboarding')) {
          const next = new URLSearchParams(window.location.search).get('next');
          router.push(getSafeNext(next) || '/trader');
        } else if (!isTraderTerminal && isAppShellPath(pathname)) {
          router.push('/trader');
        }
        return;
      }

      if (!skipsForcedOnboarding(user) && isOnboardingIncomplete(user)) {
        if (pathname !== ONBOARDING_PATH) {
          router.push(ONBOARDING_PATH);
        }
        return;
      }

      if (user && isLoginRootPath(pathname)) {
        const next = new URLSearchParams(window.location.search).get('next');
        router.push(getSafeNext(next) || '/home');
      }
    }
  }, [accessToken, isInitializing, router, pathname, user]);

  return (
    <>
      <NextTopLoader color="#2440ff" showSpinner height={2} />
      <AuthProvider>
        <ThemeProvider defaultTheme="light">
          <AuthInitializingProvider
            requireAuth={requireAuth}
            deferLoginFormUntilAuthReady={deferLoginFormUntilAuthReady}
          >
            {children}
          </AuthInitializingProvider>
        </ThemeProvider>
        <AlertsContainer />
      </AuthProvider>
    </>
  );
}
