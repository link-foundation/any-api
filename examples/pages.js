import { convertPage } from '../src/api.js';

// These are invented examples. Conversion never contacts the origin.
const samples = [
  {
    url: 'https://en.wikipedia.org/wiki/Example',
    raw: '<h1 id="firstHeading">Example</h1><div id="mw-content-text"><p>A demonstration.</p><h2>Usage</h2><p>Show a pattern.</p></div>',
  },
  {
    url: 'https://stackoverflow.com/questions/7/example',
    raw: '<h1>How to sum?</h1><div id="question"><p class="post-text">Two plus two?</p></div><div class="answer accepted-answer" data-answerid="8"><p class="post-text">Four.</p></div>',
  },
  {
    url: 'https://example.com/guide/',
    raw: '<main><h1>Manual</h1><p>Read the <a href="api">API</a>.</p></main>',
  },
  {
    url: 'https://example.com/books.json',
    contentType: 'application/json',
    raw: '{"books":[{"title":"June","available":true}]}',
  },
  {
    url: 'https://example.com/notes.txt',
    contentType: 'text/plain',
    raw: 'First line\nSecond line',
  },
];

for (const { raw, ...source } of samples) {
  console.log(convertPage(raw, source).notation);
}
