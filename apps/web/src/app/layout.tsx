import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import type { CSSProperties } from 'react';

import { RouteShell } from '../components/layout/route-shell';
import { AuthProvider } from '../features/auth/auth-provider';
import { OnboardingGate } from '../features/onboarding/onboarding-gate';
import {
  clubThemeToCssProperties,
  resolveDefaultKurvenfunkTheme,
} from '../features/personalization/club-theme';
import { PersonalizedClubTheme } from '../features/personalization/personalized-club-theme';
import { JsonLd } from '../components/seo/json-ld';
import { env } from '../lib/env';
import { organizationJsonLd, SITE_DESCRIPTION, SITE_NAME, websiteJsonLd } from '../lib/seo';

import '@kurvenfunk/ui/tokens.css';
import '@kurvenfunk/ui/components.css';
import './globals.css';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  metadataBase: new URL(env.WEB_URL),
  applicationName: SITE_NAME,
  title: { default: `${SITE_NAME} – Österreichischer Fußball`, template: `%s | ${SITE_NAME}` },
  description: SITE_DESCRIPTION,
  openGraph: {
    type: 'website',
    siteName: SITE_NAME,
    locale: 'de_AT',
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
  },
  twitter: { card: 'summary' },
};

const defaultKurvenfunkThemeStyle = clubThemeToCssProperties(
  resolveDefaultKurvenfunkTheme(),
) as CSSProperties;

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html
      lang="de-AT"
      className={`${geistSans.variable} ${geistMono.variable}`}
      style={defaultKurvenfunkThemeStyle}
    >
      <body>
        <JsonLd data={[organizationJsonLd(env.WEB_URL), websiteJsonLd(env.WEB_URL)]} />
        <AuthProvider apiUrl={env.API_URL} authUrl={env.AUTH_URL}>
          <PersonalizedClubTheme apiUrl={env.API_URL} />
          <OnboardingGate>
            <RouteShell apiUrl={env.API_URL}>{children}</RouteShell>
          </OnboardingGate>
        </AuthProvider>
      </body>
    </html>
  );
}
