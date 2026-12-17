import { parseHTML } from 'linkedom';
import { resolveLink, htmlDocument, dataDocument } from './discovery.js';

const clean = (value) => value?.replace(/\s+/gu, ' ').trim() || '';
function text(node) {
  if (node?.nodeType === 9) {
    return clean(
      Array.from(node.childNodes, (child) => child.textContent).join(' ')
    );
  }
  return clean(node?.textContent);
}
const selectText = (root, selector) => text(root.querySelector(selector));

function links(root, base) {
  const result = [];
  for (const anchor of root.querySelectorAll('a[href]')) {
    const url = resolveLink(anchor.getAttribute('href'), base);
    if (url) {
      result.push({ url, label: text(anchor) });
    }
  }
  return result;
}

function article(root) {
  const lead = [];
  const sections = [];
  let paragraphs = lead;
  for (const node of root.querySelectorAll('p,h2,h3,h4,h5,h6')) {
    const value = text(node);
    if (!value) {
      continue;
    }
    if (node.localName === 'p') {
      paragraphs.push(value);
    } else {
      paragraphs = [];
      sections.push({
        level: Number(node.localName[1]),
        heading: value,
        paragraphs,
      });
    }
  }
  return { kind: 'article', lead, sections };
}

const bodySelector = '.js-post-body, .post-text, [itemprop="text"], .s-prose';

function codeBlocks(body) {
  return Array.from(
    body?.querySelectorAll('pre') || [],
    (block) => block.textContent
  );
}

function post(node, idAttribute) {
  const body = node.querySelector(bodySelector);
  const votes = node.querySelector('.js-vote-count, [itemprop="upvoteCount"]');
  return {
    id: node.getAttribute(idAttribute) || '',
    body: text(body),
    code: codeBlocks(body),
    author:
      selectText(node, '.post-signature.owner .user-details a') ||
      selectText(node, '.user-details a, [itemprop="author"]'),
    score: votes?.getAttribute('data-value') || text(votes),
  };
}

function stackOverflow(document, question) {
  const answers = [];
  for (const node of document.querySelectorAll('.answer, [data-answerid]')) {
    if (node.parentElement?.closest('.answer, [data-answerid]')) {
      continue;
    }
    const answer = post(node, 'data-answerid');
    if (answer.body) {
      answers.push({
        ...answer,
        accepted:
          node.classList.contains('accepted-answer') ||
          node.getAttribute('itemprop') === 'acceptedAnswer' ||
          Boolean(
            node.querySelector('.js-accepted-answer-indicator:not(.d-none)')
          ),
      });
    }
  }
  return {
    kind: 'question',
    question: post(question, 'data-questionid'),
    tags: Array.from(question.querySelectorAll('.post-tag'), text),
    answers,
  };
}

const list = (value) => (Array.isArray(value) ? value : [value]);
const string = (value) => (typeof value === 'string' ? value : '');

function schemaPost(value) {
  return {
    id: string(value['@id']) || string(value.url),
    body: clean(string(value.text)),
    author: string(value.author?.name) || string(value.author),
    score:
      typeof value.upvoteCount === 'number'
        ? String(value.upvoteCount)
        : string(value.upvoteCount),
    code: [],
  };
}

// A question can contain answers, each with its own author and comments.
// Read properties only from the item's own scope.
function microdataPost(node) {
  function property(name) {
    return Array.from(node.querySelectorAll(`[itemprop="${name}"]`)).find(
      (element) => element.parentElement.closest('[itemscope]') === node
    );
  }
  const author = property('author');
  const body = property('text');
  return {
    id:
      node.getAttribute('itemid') ||
      property('url')?.getAttribute('href') ||
      node.id,
    body: text(body),
    code: codeBlocks(body),
    author: author
      ? selectText(author, '[itemprop="name"]') || text(author)
      : '',
    score: text(property('upvoteCount')),
  };
}

function microdataQuestion(question) {
  const title = selectText(question, '[itemprop="name"]');
  const answers = Array.from(
    question.querySelectorAll(
      '[itemprop="acceptedAnswer"],[itemprop="suggestedAnswer"]'
    ),
    (node) => ({
      ...microdataPost(node),
      accepted: node.getAttribute('itemprop') === 'acceptedAnswer',
    })
  );
  return {
    kind: 'question',
    title,
    question: microdataPost(question),
    tags: [],
    answers,
  };
}

function schemaAnswers(question) {
  const answers = [];
  for (const key of ['acceptedAnswer', 'suggestedAnswer']) {
    for (const answer of list(question[key])) {
      if (string(answer?.text)) {
        answers.push({
          ...schemaPost(answer),
          accepted: key === 'acceptedAnswer',
        });
      }
    }
  }
  return answers;
}

// Read embedded data only. Do not fetch contexts or evaluate scripts.
function* schemaQuestions(document) {
  for (const script of document.querySelectorAll(
    'script[type="application/ld+json"]'
  )) {
    let data;
    try {
      data = JSON.parse(script.textContent);
    } catch {
      continue;
    }
    for (const entry of list(data?.['@graph'] ?? data)) {
      for (const question of list(entry?.mainEntity ?? entry)) {
        if (
          !list(question?.['@type']).includes('Question') ||
          !string(question.name)
        ) {
          continue;
        }
        yield {
          kind: 'question',
          title: question.name,
          question: schemaPost(question),
          tags: [],
          answers: schemaAnswers(question),
        };
      }
    }
  }
}

function selectRoots(document, url) {
  const stack = /(^|\.)stackoverflow\.com$/u.test(url.hostname);
  const wiki = /(^|\.)wikipedia\.org$/u.test(url.hostname);
  const question =
    stack && document.querySelector('#question, .question[data-questionid]');

  const content =
    wiki &&
    (document.querySelector('#mw-content-text .mw-parser-output') ||
      document.querySelector('#mw-content-text') ||
      document.querySelector('.mw-parser-output'));
  const root =
    content ||
    document.querySelector('main, article, [role="main"]') ||
    document.querySelector('body') ||
    document;
  return {
    question,
    root,
    isArticle: Boolean(
      content || (wiki && document.querySelector('section[data-mw-section-id]'))
    ),
  };
}

function metadata(document, root, base) {
  const title =
    selectText(
      document,
      '#firstHeading, #question-header h1, .question-hyperlink'
    ) ||
    selectText(document, 'h1') ||
    selectText(document, 'title');
  return {
    title,
    description: clean(
      document
        .querySelector('meta[name="description"]')
        ?.getAttribute('content')
    ),
    language: document.documentElement?.getAttribute('lang') || '',
    links: links(root, base),
  };
}

function embeddedApis(scripts, details, base) {
  for (const script of scripts) {
    try {
      const data = JSON.parse(script.textContent);
      if (data?.openapi || data?.swagger) {
        details.operations.push(
          ...dataDocument(data, base.href || base).operations
        );
      }
    } catch {
      // Ignore malformed embedded API descriptions.
    }
  }
}

export function readHtml(raw, url) {
  const { document } = parseHTML(raw);
  const scripts = document.querySelectorAll(
    'script[type="application/json"],script[type="application/vnd.oai.openapi+json"]'
  );
  const schemas = [...schemaQuestions(document)];
  const href = document.querySelector('base[href]')?.getAttribute('href');
  const base = (href && resolveLink(href, url)) || url;
  for (const node of document.querySelectorAll(
    'script,style,template,noscript,.mw-editsection,[hidden]'
  )) {
    node.remove();
  }
  for (const node of document.querySelectorAll(
    'p,br,li,div,pre,summary,dt,dd,h1,h2,h3,h4,h5,h6,tr,td'
  )) {
    node.after(' ');
  }
  const { question, root, isArticle } = selectRoots(document, url);
  const common = metadata(document, root, base);
  const posts = [
    ...schemas,
    ...Array.from(
      document.querySelectorAll(
        '[itemscope][itemtype="https://schema.org/Question"],[itemscope][itemtype="http://schema.org/Question"]'
      ),
      microdataQuestion
    ),
  ];
  if (question && question.querySelector(bodySelector)) {
    posts.unshift({
      title: common.title,
      ...stackOverflow(document, question),
    });
  }
  const questions = posts.map((post) => ({
    title: post.title || post.question.body,
    answers: post.answers.map((answer) => answer.body),
    evidence: post.kind,
  }));
  const details = htmlDocument(document, root, base, questions);
  const seen = new Set();
  details.questions = details.questions.filter(
    ({ title }) => title && !seen.has(title) && seen.add(title)
  );
  embeddedApis(scripts, details, base);
  const structured =
    posts[0] ||
    (isArticle
      ? article(root)
      : {
          kind: 'page',
          headings: Array.from(
            root.querySelectorAll('h1,h2,h3,h4,h5,h6'),
            text
          ),
          text: text(root),
        });
  return { structured: { ...common, ...structured }, document: details };
}
