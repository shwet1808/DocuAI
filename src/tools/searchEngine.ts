// =============================================================================
// searchEngine.ts
// Searches DuckDuckGo HTML results and returns the top unique URLs.
// =============================================================================

import { CheerioCrawler, Configuration } from 'crawlee';

/** Searches DuckDuckGo for a query and returns up to 5 unique result URLs. */
export async function searchDuckDuckGo(query: string): Promise<string[]> {
  const links = new Set<string>();
  const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;

  const config = new Configuration({
    persistStorage: false,
    purgeOnStart: true,
  });

  const crawler = new CheerioCrawler(
    {
      maxRequestsPerCrawl: 1,
      maxRequestRetries: 1,
      requestHandlerTimeoutSecs: 20,
      requestHandler: async ({ $ }) => {
        $('.result__url, .result__snippet, a.result__link').each((_, element) => {
          const href = $(element).attr('href');
          if (!href) return;

          let targetUrl = '';
          if (href.includes('uddg=')) {
            const match = href.match(/[&?]uddg=([^&]+)/);
            if (!match?.[1]) return;
            try {
              targetUrl = decodeURIComponent(match[1]);
            } catch {
              return;
            }
          } else if (
            (href.startsWith('http://') || href.startsWith('https://')) &&
            !href.includes('duckduckgo.com/')
          ) {
            targetUrl = href;
          }

          if (
            targetUrl.startsWith('http://') ||
            targetUrl.startsWith('https://')
          ) {
            links.add(targetUrl);
          }
        });
      },
    },
    config,
  );

  await crawler.run([searchUrl]);

  return [...links].slice(0, 5);
}
