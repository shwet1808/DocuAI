// =============================================================================
// deepScraper.ts
// Fetches pages and converts the main article content to compact Markdown.
// =============================================================================

import { Readability } from '@mozilla/readability';
import { CheerioCrawler, Configuration } from 'crawlee';
import { JSDOM } from 'jsdom';
import TurndownService from 'turndown';

const MAX_MARKDOWN_LENGTH = 800;

export interface ScrapedResult {
  url: string;
  title: string;
  markdown: string;
}

/** Scrapes the provided URLs and returns Markdown content in input order. */
export async function scrapeUrls(urls: readonly string[]): Promise<ScrapedResult[]> {
  if (urls.length === 0) return [];

  const resultsByUrl = new Map<string, ScrapedResult>();
  const turndownService = new TurndownService();

  const config = new Configuration({
    persistStorage: false,
    purgeOnStart: true,
  });

  const crawler = new CheerioCrawler(
    {
      maxConcurrency: 5,
      maxRequestRetries: 1,
      requestHandlerTimeoutSecs: 30,
      requestHandler: async ({ request, body }) => {
        try {
          const dom = new JSDOM(body, { url: request.url });
          try {
            const reader = new Readability(dom.window.document);
            const article = reader.parse();

            let title: string;
            let markdown: string;

            if (article) {
              title = article.title || request.url;
              markdown = turndownService.turndown(article.content || '');
            } else {
              title = dom.window.document.title || request.url;
              const bodyText = dom.window.document.body?.textContent || '';
              markdown = turndownService.turndown(bodyText);
            }

            markdown = markdown
              .replace(/[\t ]+/g, ' ')
              .replace(/\n{3,}/g, '\n\n')
              .trim();

            if (markdown.length > MAX_MARKDOWN_LENGTH) {
              markdown = markdown.slice(0, MAX_MARKDOWN_LENGTH) + '\n... (truncated)';
            }

            resultsByUrl.set(request.url, { url: request.url, title, markdown });
          } finally {
            dom.window.close();
          }
        } catch (error: unknown) {
          console.error(`Error processing content for ${request.url}:`, error);
        }
      },
      failedRequestHandler: async ({ request, error }) => {
        console.error(`Failed crawling request ${request.url}:`, error);
      },
    },
    config,
  );

  await crawler.run([...urls]);

  return urls
    .map((url) => resultsByUrl.get(url))
    .filter((result): result is ScrapedResult => result !== undefined);
}
