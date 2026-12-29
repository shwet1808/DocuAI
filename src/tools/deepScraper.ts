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

export async function scrapeUrls(urls: string[]): Promise<ScrapedResult[]> {
  const results: ScrapedResult[] = [];
  const turndownService = new TurndownService();

  const config = new Configuration({
    persistStorage: false,
    purgeOnStart: true,
  });

  const crawler = new CheerioCrawler({
    maxConcurrency: 5,
    requestHandler: async ({ request, body }) => {
      try {
        const dom = new JSDOM(body, { url: request.url });
        const reader = new Readability(dom.window.document);
        const article = reader.parse();

        let title = '';
        let markdown = '';

        if (article) {
          title = article.title || request.url;
          markdown = turndownService.turndown(article.content || '');
        } else {
          // Fallback to basic text content extraction if readability fails
          title = dom.window.document.title || request.url;
          const bodyText = dom.window.document.body?.textContent || '';
          markdown = turndownService.turndown(bodyText);
        }

        // Normalize horizontal spacing while preserving headings and paragraphs
        markdown = markdown
          .replace(/[\t ]+/g, ' ')
          .replace(/\n{3,}/g, '\n\n')
          .trim();

        // Truncate to keep prompt contexts compact
        if (markdown.length > MAX_MARKDOWN_LENGTH) {
          markdown = markdown.slice(0, MAX_MARKDOWN_LENGTH) + '\n... (truncated)';
        }

        results.push({
          url: request.url,
          title,
          markdown,
        });
      } catch (err) {
        console.error(`Error processing content for ${request.url}:`, err);
      }
    },
    failedRequestHandler: async ({ request, error }) => {
      console.error(`Failed crawling request ${request.url}:`, error);
    },
  }, config);

  if (urls.length > 0) {
    await crawler.run(urls);
  }

  return results;
}
