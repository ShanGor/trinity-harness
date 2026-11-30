import type { ReactElement } from 'react';
import { Flex, Tag, Typography } from 'antd';
import {
  browserErrorSchema,
  browserResultSchema,
  webResearchResultSchema,
} from '@trinity-harness/contracts';

function displayableResult(content: string): unknown {
  try {
    return JSON.parse(content) as unknown;
  } catch {
    return undefined;
  }
}

function displayCost(amount: string): string {
  return amount.replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1');
}

/** Show the selected retrieval provider and representation in execution history. */
export function ToolResultContent({ content }: { content: string }): ReactElement {
  const value = displayableResult(content);
  const api = webResearchResultSchema.safeParse(value);
  if (api.success) {
    const result = api.data;
    const action = result.provenance.operation === 'search' ? 'Search' : 'Fetch';
    const label = result.saved
      ? 'Saved observation · no network'
      : result.evidenceClass === 'discovery'
        ? 'Discovery · page not read'
        : 'Provider Markdown';
    return (
      <div className="web-research-tool-result">
        <Flex gap={8} wrap align="center">
          <Tag color="blue">DeepSeek {action} API</Tag>
          <Tag>{label}</Tag>
          {result.retrievalCost && (
            <Typography.Text type="secondary">
              Retrieval cost · {result.retrievalCost.currency}{' '}
              {displayCost(result.retrievalCost.amount)}
            </Typography.Text>
          )}
          {result.retrievalCost === null && (
            <Typography.Text type="secondary">No charge · no search results</Typography.Text>
          )}
        </Flex>
        <Typography.Paragraph strong style={{ marginTop: 8, marginBottom: 4 }}>
          {result.title}
        </Typography.Paragraph>
        {result.discoveryResults?.map((item) => (
          <div className="web-research-tool-source" key={item.resultId}>
            <a href={item.url} target="_blank" rel="noopener noreferrer">
              {item.title || item.url}
            </a>
            {(item.snippet || item.summary) && (
              <Typography.Paragraph type="secondary" style={{ margin: '2px 0 8px' }}>
                {item.snippet || item.summary}
              </Typography.Paragraph>
            )}
          </div>
        ))}
        {result.blocks.map((block, index) => (
          <Typography.Paragraph key={`${block.id}-${index}`} style={{ whiteSpace: 'pre-wrap' }}>
            {block.text}
          </Typography.Paragraph>
        ))}
        {(result.captureTruncated || result.providerOverReturned) && (
          <Typography.Text type="secondary">
            {result.captureTruncated ? 'Result shortened to fit the evidence limit. ' : ''}
            {result.providerOverReturned ? 'The provider returned more results than shown.' : ''}
          </Typography.Text>
        )}
      </div>
    );
  }

  const browser = browserResultSchema.safeParse(value);
  if (browser.success && ['web_search', 'web_fetch'].includes(browser.data.operation)) {
    const result = browser.data;
    const label = result.saved
      ? 'Saved observation · no network'
      : result.operation === 'web_search'
        ? 'Discovery · page not read'
        : 'Rendered browser page';
    return (
      <div className="web-research-tool-result">
        <Flex gap={8} wrap align="center">
          <Tag color="green">
            {result.operation === 'web_search' ? 'Browser · Google Search' : 'Browser'}
          </Tag>
          {result.providerFallback && (
            <Tag color="orange">DeepSeek fallback · {result.providerFallback.errorCode}</Tag>
          )}
          <Tag>{label}</Tag>
        </Flex>
        <Typography.Paragraph strong style={{ marginTop: 8, marginBottom: 4 }}>
          {result.title || result.url || 'Browser observation'}
        </Typography.Paragraph>
        {result.links?.map((link) => (
          <div className="web-research-tool-source" key={`${link.blockId}-${link.url}`}>
            <a href={link.url} target="_blank" rel="noopener noreferrer">
              {link.title || link.url}
            </a>
          </div>
        ))}
        {result.blocks.map((block, index) => (
          <Typography.Paragraph key={`${block.id}-${index}`} style={{ whiteSpace: 'pre-wrap' }}>
            {block.text}
          </Typography.Paragraph>
        ))}
      </div>
    );
  }

  const browserError = browserErrorSchema.safeParse(value);
  if (browserError.success && browserError.data.providerFallback)
    return (
      <div className="web-research-tool-result">
        <Flex gap={8} wrap align="center">
          <Tag color="orange">
            DeepSeek {browserError.data.providerFallback.operation} failed · Browser fallback
          </Tag>
          <Tag>{browserError.data.providerFallback.errorCode}</Tag>
        </Flex>
        <Typography.Paragraph style={{ marginTop: 8 }}>
          {browserError.data.message}
        </Typography.Paragraph>
      </div>
    );

  return (
    <Typography.Text code style={{ whiteSpace: 'pre-wrap' }}>
      {content}
    </Typography.Text>
  );
}
