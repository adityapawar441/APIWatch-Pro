import PDFDocument from 'pdfkit';
import { createRequire } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import { names, type DataSpec } from '../types/reports.js';
import { type Data, time, clean, type Value } from './data.js';
const require = createRequire(import.meta.url);
const navy = '#122442',
  indigo = '#5049db',
  gray = '#536681',
  green = '#047857',
  amber = '#b45309',
  red = '#be123c';
export function renderPdf(s: DataSpec, d: Data, signal: AbortSignal) {
  const doc = new PDFDocument({
    size: 'A4',
    autoFirstPage: false,
    margin: 0,
    info: { Title: clean(s.reportName), Author: 'APIWatch Pro' },
  });
  for (const variant of ['latin', 'latin-ext', 'greek', 'cyrillic'])
    for (const weight of [400, 700]) {
      const font = 'noto-sans-' + variant + '-' + weight + '-normal.woff';
      doc.registerFont(variant + weight, require.resolve('@fontsource/noto-sans/files/' + font));
    }
  const number = (v: Value) => (v == null || v === '' ? '—' : String(v));
  let page = 0,
    y = 0;
  const x = 40,
    w = 515,
    bottom = 784;
  function text(
    value: string,
    left: number,
    top: number,
    size = 9,
    color = navy,
    bold = false,
    width = 515,
  ) {
    const font = bold ? '700' : '400';
    const chunks =
      value
        .replace(/[\n\r\t]+/g, ' ')
        .match(
          /[\u0400-\u052f]+|[\u0370-\u03ff]+|[\u0100-\u024f]+|[^\u0100-\u024f\u0370-\u052f]+/gu,
        ) ?? [];
    let remaining = width;
    for (const token of chunks) {
      const family = /^[\u0400-\u052f]/.test(token)
        ? 'cyrillic'
        : /^[\u0370-\u03ff]/.test(token)
          ? 'greek'
          : /^[\u0100-\u024f]/.test(token)
            ? 'latin-ext'
            : 'latin';
      doc
        .font(family + font)
        .fontSize(size)
        .fillColor(color);
      let part = token;
      const truncated = doc.widthOfString(part) > remaining;
      if (truncated) {
        let end = 0;
        while (end < part.length && doc.widthOfString(part.slice(0, end + 1) + '...') <= remaining)
          end++;
        part = end ? part.slice(0, end) + '...' : '';
      }
      doc.text(part, left, top, { lineBreak: false });
      const used = doc.widthOfString(part);
      left += used;
      remaining -= used;
      if (truncated) break;
    }
  }
  function lines(value: string, width: number, size = 9) {
    const output: string[] = [];
    doc.font('latin400').fontSize(size);
    for (const paragraph of value.replace(/\r/g, '').split('\n')) {
      let line = '';
      for (const ch of paragraph) {
        if (doc.widthOfString(line + ch) > width * 0.87) {
          output.push(line);
          line = '';
        }
        line += ch;
      }
      output.push(line);
    }
    return output;
  }
  function rect(left: number, top: number, width: number, height: number, fill: string) {
    doc.rect(left, top, width, height).fill(fill);
  }
  function start() {
    signal.throwIfAborted();
    if (++page > 500) throw Error('Page limit exceeded');
    doc.addPage();
    rect(0, 0, 595, 5, indigo);
    rect(x, 32, 18, 18, indigo);
    doc
      .moveTo(43, 41)
      .lineTo(46, 41)
      .lineTo(48, 37)
      .lineTo(51, 45)
      .lineTo(53, 41)
      .lineTo(55, 41)
      .lineWidth(1.3)
      .stroke('white');
    text('APIWatch Pro', 65, 32, 12, navy, true);
    text(names[s.reportType].toUpperCase(), 325, 34, 9, indigo, true, 230);
    rect(x, 63, w, 1, '#dfe4ee');
    rect(x, 798, w, 1, '#dfe4ee');
    text('PRIVATE    /    ' + d.workspace, x, 807, 8, gray, true, 360);
    text('Page ' + page, 490, 807, 8, gray);
    y = 78;
  }
  function room(n: number) {
    if (y + n > bottom) start();
  }
  function heading(title: string) {
    room(42);
    text(title, x, y, 12, navy, true);
    y += 25;
  }
  function paragraph(str: string) {
    for (const line of lines(str, w)) {
      room(15);
      text(line, x, y, 9, gray);
      y += 15;
    }
    y += 4;
  }
  async function draw() {
    start();
    for (const line of lines(clean(s.reportName), w, 20)) {
      text(line, x, y, 20, navy, true);
      y += 30;
    }
    paragraph(d.workspace + '   /   ' + s.timezone);
    paragraph('Period   ' + time(s, s.startDate) + '   to   ' + time(s, s.endDate));
    paragraph('Generated   ' + time(s, new Date()) + '    •    Data cutoff   ' + time(s, s.cutoff));
    y += 6;
    if (s.filters.summary) {
      heading('Executive summary');
      const metrics = Object.entries(d.metrics);
      for (let i = 0; i < metrics.length; i += 3) {
        room(60);
        metrics.slice(i, i + 3).forEach(([key, v], j) => {
          const left = x + j * 174;
          rect(left, y, 167, 53, '#f3f5fc');
          text(key, left + 10, y + 6, 8, gray, true, 147);
          text(
            number(v),
            left + 10,
            y + 20,
            14,
            /critical|failed/i.test(key) && v
              ? red
              : key === 'Successful' || key === 'Accepted'
                ? green
                : key.includes('Estimated')
                  ? amber
                  : indigo,
            true,
            147,
          );
        });
        y += 60;
      }
      paragraph(
        d.checks.Scheduled +
          ' scheduled checks   /   ' +
          d.checks.Manual +
          ' manual checks   /   ' +
          d.checks.Infrastructure +
          ' infrastructure failures',
      );
    }
    if (s.filters.charts)
      for (const chart of d.charts) {
        const list = chart.values;
        if (!list.length) {
          room(52);
          heading(chart.title);
          paragraph('Insufficient data for this chart.');
          continue;
        }
        const max = Math.max(1, ...list.map((v) => v.value));
        for (let i = 0; i < list.length; i += 10) {
          const block = list.slice(i, i + 10);
          room(40 + block.length * 17);
          heading(chart.title + '  /  ' + chart.unit + (i ? '  (continued)' : ''));
          for (const item of block) {
            text(item.name, x, y, 8, gray, false, 156);
            rect(204, y + 3, 264, 7, '#eef1fa');
            rect(
              204,
              y + 3,
              (264 * item.value) / max,
              7,
              item.name === 'critical' || item.name === '5xx'
                ? red
                : chart.unit === '%' && item.value > 100
                  ? amber
                  : indigo,
            );
            text(number(item.value), 478, y - 1, 9, navy, true, 76);
            y += 17;
          }
          y += 10;
        }
      }
    heading('Measurement notes');
    for (const note of d.notes) paragraph(note);
    if (s.filters.details) {
      if (!d.rows.length) paragraph('No matching records for this period.');
      for (const [index, row] of d.rows.entries()) {
        if (index % 8 === 0) {
          await setImmediate();
          signal.throwIfAborted();
          if (doc.destroyed) return;
        }
        const entries = Object.entries(row);
        function header() {
          rect(x, y, w, 22, navy);
          text(
            'Record ' + (index + 1) + ' of ' + d.rows.length + '    /    ' + entries[0][0],
            x + 8,
            y + 4,
            9,
            'white',
            true,
            164,
          );
          text(number(entries[0][1]), 216, y + 4, 9, 'white', true, 325);
          y += 22;
        }
        const cells = entries.map(([k, v]) => [k, lines(number(v), 330)] as const);
        const height = cells.reduce((n, c) => n + c[1].length * 13 + 5, 32);
        room(Math.min(height, 690));
        header();
        for (const [i, [key, content]] of cells.entries()) {
          for (const [j, str] of content.entries()) {
            if (y + 18 > bottom) {
              start();
              header();
            }
            const h = 13 + (j === content.length - 1 ? 5 : 0);
            rect(x, y, w, h, i % 2 ? '#ffffff' : '#f3f5fb');
            rect(205, y, 1, h, '#dce3ef');
            if (!j) text(key, x + 8, y + 2, 8, gray, true, 150);
            text(str, 216, y + 1, 9, navy, false, 330);
            y += h;
          }
        }
        rect(x, y, w, 1, '#dce3ef');
        y += 13;
      }
    }
    doc.end();
  }
  void draw().catch((err) => doc.destroy(err));
  return doc;
}
