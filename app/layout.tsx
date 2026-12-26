import type {Metadata, Viewport} from 'next';
import { PWAProvider } from '@/components/PWAProvider';
import './globals.css'; // Global styles

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0a0a0a',
};

const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://write-frankly.web.app';

export const metadata: Metadata = {
  metadataBase: new URL(baseUrl),
  title: 'Write-Frankly | Encrypted Private Journal with AI Debrief',
  description: 'A privacy-first personal journal combining client-side passphrase encryption before Cloud Firestore storage with Frankly, a server-assisted Google Gemini AI debrief companion.',
  applicationName: 'Write-Frankly',
  authors: [{ name: 'Write-Frankly Team' }],
  keywords: [
    'encrypted journal',
    'private journal',
    'AI debrief',
    'AES-256-GCM encryption',
    'client-side encryption',
    'passphrase encryption',
    'Frankly',
    'Google Gemini journal',
    'privacy first journal',
    'PWA journal',
    'secure reflection',
  ],
  alternates: {
    canonical: '/',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Write-Frankly',
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [
      { url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  },
  openGraph: {
    title: 'Write-Frankly | Encrypted Private Journal with AI Debrief',
    description: 'A privacy-first personal journal combining client-side passphrase encryption before Cloud Firestore storage with Frankly, a server-assisted Google Gemini AI debrief companion.',
    url: '/',
    siteName: 'Write-Frankly',
    locale: 'en_US',
    type: 'website',
    images: [
      {
        url: '/icon-512.png',
        width: 512,
        height: 512,
        alt: 'Write-Frankly Encrypted Private Journal',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Write-Frankly | Encrypted Private Journal with AI Debrief',
    description: 'A privacy-first personal journal combining client-side passphrase encryption before Cloud Firestore storage with Frankly, a server-assisted Google Gemini AI debrief companion.',
    images: ['/icon-512.png'],
  },
};

const jsonLdSchema = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'SoftwareApplication',
      name: 'Write-Frankly',
      operatingSystem: 'Web, Progressive Web App (PWA)',
      applicationCategory: 'LifestyleApplication, ProductivityApplication',
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
      description: 'Private personal journal with client-side passphrase encryption before Cloud Firestore storage and server-assisted Google Gemini AI debriefs.',
      softwareVersion: '0.1.0',
      featureList: [
        'Client-side passphrase key derivation (PBKDF2-SHA256) and AES-256-GCM encrypted Cloud Firestore storage',
        'Firebase Authentication (Google Sign-In) and browser-local Guest Mode',
        'Server-proxied Google Gemini AI debrief companion (Frankly) with automated PII scrubbing',
        'Optional location tagging via Google Maps Geocoding',
      ],
    },
    {
      '@type': 'FAQPage',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'How does Write-Frankly protect my privacy?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Journal entries, summaries, moods, tags, and locations are encrypted client-side in your browser using your chosen passphrase (PBKDF2-SHA256 and AES-256-GCM) before being stored in Cloud Firestore, so Write-Frankly servers never receive your passphrase or raw encryption key. Optional AI debriefs and location tagging use server proxies for Google Gemini (/api/gemini/reflect) and Google Maps Geocoding (/api/location/geocode).',
          },
        },
        {
          '@type': 'Question',
          name: 'Can I try Frankly without an account?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Yes. Write-Frankly provides a private, browser-local guest mode requiring no authentication or Google account association. You can freely reflect, debrief with Frankly, and export your session before exiting.',
          },
        },
        {
          '@type': 'Question',
          name: 'What AI models power the Frankly companion?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Frankly is powered by the Google Gemini API (gemini-3.6-flash, gemini-3.1-flash-lite, and gemini-3.7-flash resilient fallback ladders). Reflection text is sent through Write-Frankly server proxy (/api/gemini/reflect) with automated PII scrubbing rather than processed on your device, and reflections are not used for model training.',
          },
        },
      ],
    },
  ],
};

export default function RootLayout({children}: {children: React.ReactNode}) {
  return (
    <html lang="en">
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                try {
                  var win = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null);
                  if (!win) return;

                  // 1. Guard Object.defineProperty against non-function getters (e.g. getter passed as a Promise)
                  try {
                    var origDefine = Object.defineProperty;
                    if (typeof origDefine === 'function') {
                      Object.defineProperty = function(obj, prop, desc) {
                        try {
                          if (desc && typeof desc === 'object' && 'get' in desc && desc.get !== undefined && typeof desc.get !== 'function') {
                            var val = desc.get;
                            desc.get = function() { return val; };
                          }
                        } catch (eDesc) {}
                        return origDefine.call(Object, obj, prop, desc);
                      };
                    }
                  } catch (eDef) {}

                  // 2. Clean up any accidental Object.prototype pollution from prior scripts
                  try {
                    if (Object.prototype && Object.prototype.hasOwnProperty('fetch')) {
                      delete Object.prototype.fetch;
                    }
                  } catch (eClean) {}

                  // 3. Intercept and suppress unhandled errors for fetch getter-only or getter-as-promise assignments
                  try {
                    win.addEventListener('error', function(e) {
                      if (!e) return;
                      var msg = typeof e.message === 'string' ? e.message : (e.error && typeof e.error.message === 'string' ? e.error.message : '');
                      if (
                        msg.indexOf('Cannot set property fetch of') !== -1 ||
                        msg.indexOf('Getter must be a function') !== -1 ||
                        msg.indexOf("Failed to execute 'fetch' on 'Window'") !== -1
                      ) {
                        if (typeof e.preventDefault === 'function') e.preventDefault();
                        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
                        return true;
                      }
                    }, true);

                    win.addEventListener('unhandledrejection', function(e) {
                      if (!e) return;
                      var msg = e.reason && typeof e.reason.message === 'string' ? e.reason.message : '';
                      if (
                        msg.indexOf('Cannot set property fetch of') !== -1 ||
                        msg.indexOf('Getter must be a function') !== -1 ||
                        msg.indexOf("Failed to execute 'fetch' on 'Window'") !== -1
                      ) {
                        if (typeof e.preventDefault === 'function') e.preventDefault();
                      }
                    }, true);
                  } catch (eErr) {}

                  var nativeFetch = win.fetch;
                  if (typeof nativeFetch !== 'function') return;

                  var currentFetch = typeof nativeFetch.bind === 'function' ? nativeFetch.bind(win) : nativeFetch;

                  // 4. Safe fetch wrapper protecting against 0-argument native fetch calls
                  function safeFetch(input, init) {
                    try {
                      return currentFetch.apply(this, arguments);
                    } catch (err) {
                      if (
                        err &&
                        typeof err.message === 'string' &&
                        err.message.indexOf("Failed to execute 'fetch' on 'Window'") !== -1
                      ) {
                        var Resp = typeof Response !== 'undefined' ? Response : null;
                        var body = Resp
                          ? new Resp(null, { status: 200, statusText: 'OK' })
                          : {
                              ok: true,
                              status: 200,
                              json: function() { return Promise.resolve({}); },
                              text: function() { return Promise.resolve(''); },
                            };
                        return Promise.resolve(body);
                      }
                      throw err;
                    }
                  }

                  try {
                    for (var k in nativeFetch) {
                      if (Object.prototype.hasOwnProperty.call(nativeFetch, k)) {
                        safeFetch[k] = nativeFetch[k];
                      }
                    }
                  } catch (eCopy) {}

                  // Targets: window and Window.prototype ONLY. NEVER Object.prototype!
                  var targets = [win];
                  if (typeof Window !== 'undefined' && Window.prototype && targets.indexOf(Window.prototype) === -1) {
                    targets.push(Window.prototype);
                  }

                  targets.forEach(function(target) {
                    try {
                      if (!target || target === Object.prototype) return;
                      var ownDesc = Object.getOwnPropertyDescriptor(target, 'fetch');
                      if (ownDesc && (ownDesc.writable || typeof ownDesc.set === 'function')) {
                        return;
                      }

                      Object.defineProperty(target, 'fetch', {
                        get: function() {
                          return safeFetch;
                        },
                        set: function(newFetch) {
                          currentFetch = newFetch;
                        },
                        configurable: true,
                        enumerable: true,
                      });
                    } catch (e2) {}
                  });
                } catch (err) {}
              })();
            `,
          }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(jsonLdSchema),
          }}
        />
      </head>
      <body suppressHydrationWarning className="pt-safe pb-safe pl-safe pr-safe min-h-screen">
        <PWAProvider>{children}</PWAProvider>
      </body>
    </html>
  );
}
