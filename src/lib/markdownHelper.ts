import LinkifyIt from "linkify-it";

type Range = { start: number; end: number };
type Match = Range & { url: string };

// Create a linkify instance restricted to http/https and without fuzzy www/email/IP
function createLinkifier() {
  const linkify = LinkifyIt();
  // Be strict: do not auto-link emails, IPs, or "www." without schema
  linkify.set({ fuzzyEmail: false, fuzzyIP: false, fuzzyLink: false });
  return linkify;
}

// Collect regions to skip (code blocks, inline code, HTML, and named markdown links)
// Also collect special matches we want to handle ourselves: angle-bracket autolinks and empty-text links [](...)
function collectSkipsAndSpecialMatches(text: string): {
  skips: Range[];
  specials: Match[];
} {
  const skips: Range[] = [];
  const specials: Match[] = [];

  const len = text.length;
  let i = 0;

  const isLineStart = (idx: number) => idx === 0 || text[idx - 1] === "\n";

  function addSkip(start: number, end: number) {
    if (end > start) {
      skips.push({ start, end });
    }
  }

  function addSpecial(start: number, end: number, url: string) {
    specials.push({ start, end, url });
    // Also skip inside to avoid duplicate bare-url matches
    addSkip(start, end);
  }

  function scanFencedCode(start: number): number {
    // Detect ``` or ~~~ at line start
    const ch = text[start];
    if (!isLineStart(start) || (ch !== "`" && ch !== "~")) {
      return start;
    }
    let fenceLen = 0;
    while (start + fenceLen < len && text[start + fenceLen] === ch) {
      fenceLen++;
    }
    if (fenceLen < 3) {
      return start;
    }
    // Advance to end of line
    let p = start;
    while (p < len && text[p] !== "\n") {
      p++;
    }
    // Find closing fence on its own line with >= fenceLen of same char
    let q = p + 1;
    while (q < len) {
      // start of a line
      if (isLineStart(q)) {
        let k = q;
        let cnt = 0;
        while (k < len && text[k] === ch) {
          k++;
          cnt++;
        }
        // ensure fence then only optional spaces till EOL
        if (cnt >= fenceLen) {
          let r = k;
          while (r < len && text[r] === " ") {
            r++;
          }
          if (r >= len || text[r] === "\n") {
            // include trailing newline
            return r < len ? r + 1 : r;
          }
        }
      }
      // move to next line
      while (q < len && text[q] !== "\n") {
        q++;
      }
      q++;
    }
    return start; // no close fence found
  }

  function scanInlineCode(start: number): number {
    if (text[start] !== "`") {
      return start;
    }
    // count backticks
    let fenceLen = 0;
    while (start + fenceLen < len && text[start + fenceLen] === "`") {
      fenceLen++;
    }
    let p = start + fenceLen;
    while (p < len) {
      // find same run length
      if (text[p] === "`") {
        let k = 0;
        while (p + k < len && text[p + k] === "`") {
          k++;
        }
        if (k === fenceLen) {
          return p + k; // position after closing run
        }
        p += k;
        continue;
      }
      p++;
    }
    return start; // no closing, treat as normal
  }

  function scanHtmlComment(start: number): number {
    if (text.startsWith("<!--", start)) {
      const end = text.indexOf("-->", start + 4);
      return end >= 0 ? end + 3 : start;
    }
    return start;
  }

  function scanHtmlTag(start: number): number {
    if (text[start] !== "<") {
      return start;
    }
    // Autolink like <http://...> should be handled specially, not as HTML tag
    const slice = text.slice(start, Math.min(len, start + 9));
    const isAutolink =
      slice.toLowerCase().startsWith("<http://") ||
      slice.toLowerCase().startsWith("<https://");
    if (isAutolink) {
      // find terminating '>'
      const close = text.indexOf(">", start + 1);
      if (close > start) {
        const raw = text.slice(start + 1, close); // without angle brackets
        addSpecial(start, close + 1, raw);
        return close + 1;
      }
      return start;
    }
    // HTML tag or declaration
    const next = text[start + 1];
    if (!next) {
      return start;
    }
    // comments handled elsewhere
    if (next === "!" || next === "/" || next === "?" || /[A-Za-z]/.test(next)) {
      let p = start + 1;
      let inQuote: '"' | "'" | null = null;
      while (p < len) {
        const ch = text[p];
        if (inQuote) {
          if (ch === inQuote) {
            inQuote = null;
          }
        } else if (ch === '"' || ch === "'") {
          inQuote = ch;
        } else if (ch === ">") {
          return p + 1;
        }
        p++;
      }
    }
    return start;
  }

  function scanMarkdownLinkOrEmpty(start: number): number {
    if (text[start] !== "[") {
      return start;
    }
    // find matching ']'
    let p = start + 1;
    let depth = 1;
    while (p < len) {
      const ch = text[p];
      if (ch === "\\") {
        p += 2;
        continue;
      }
      if (ch === "[") {
        depth++;
      } else if (ch === "]") {
        depth--;
        if (depth === 0) {
          break;
        }
      }
      p++;
    }
    if (p >= len || text[p] !== "]") {
      return start;
    }
    let q = p + 1;
    if (q >= len || text[q] !== "(") {
      return start;
    }
    // find matching ')', allowing nested parens in URLs by counting
    q++; // after '('
    let paren = 1;
    let r = q;
    let inAngle = false;
    while (r < len) {
      const ch = text[r];
      if (ch === "\\") {
        r += 2;
        continue;
      }
      if (ch === "<") {
        inAngle = true;
      } else if (ch === ">" && inAngle) {
        inAngle = false;
      } else if (!inAngle) {
        if (ch === "(") {
          paren++;
        } else if (ch === ")") {
          paren--;
          if (paren === 0) {
            break;
          }
        }
      }
      r++;
    }
    if (r >= len || text[r] !== ")") {
      return start;
    }

    const label = text.slice(start + 1, p);
    const urlRaw = text.slice(q, r).trim();
    // Trim optional angle brackets around URL
    const url =
      urlRaw.startsWith("<") && urlRaw.endsWith(">")
        ? urlRaw.slice(1, -1)
        : urlRaw;

    const wholeStart = start;
    const wholeEnd = r + 1;

    if (label.length === 0) {
      // empty-text link [](...): process it
      if (/^https?:\/\//i.test(url)) {
        addSpecial(wholeStart, wholeEnd, url);
      } else {
        addSkip(wholeStart, wholeEnd);
      }
    } else {
      // named link: skip entire construct
      addSkip(wholeStart, wholeEnd);
    }
    return wholeEnd;
  }

  while (i < len) {
    const ch = text[i];
    // Order: fenced code, inline code, HTML comment, HTML tag/autolink, markdown link
    let next = i;
    const fencedEnd = scanFencedCode(i);
    if (fencedEnd !== i) {
      addSkip(i, fencedEnd);
      i = fencedEnd;
      continue;
    }

    const inlineEnd = scanInlineCode(i);
    if (inlineEnd !== i) {
      addSkip(i, inlineEnd);
      i = inlineEnd;
      continue;
    }

    const commentEnd = scanHtmlComment(i);
    if (commentEnd !== i) {
      addSkip(i, commentEnd);
      i = commentEnd;
      continue;
    }

    const tagEnd = scanHtmlTag(i);
    if (tagEnd !== i) {
      addSkip(i, tagEnd);
      i = tagEnd;
      continue;
    }

    const mdLinkEnd = scanMarkdownLinkOrEmpty(i);
    if (mdLinkEnd !== i) {
      i = mdLinkEnd;
      continue;
    }

    // default advance
    i++;
  }

  // Merge overlapping/adjacent skips
  skips.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Range[] = [];
  for (const s of skips) {
    const last = merged[merged.length - 1];
    if (!last || s.start > last.end) {
      merged.push({ ...s });
    } else if (s.end > last.end) {
      last.end = s.end;
    }
  }

  return { skips: merged, specials };
}

function isInSkips(skips: Range[], start: number, end: number): boolean {
  // binary search would be overkill; linear is fine for small inputs
  return skips.some((s) => start >= s.start && end <= s.end);
}

function collectAllMatches(text: string): Match[] {
  const { skips, specials } = collectSkipsAndSpecialMatches(text);
  const matches: Match[] = [...specials];

  const linkify = createLinkifier();
  const found = linkify.match(text);
  if (found) {
    for (const m of found) {
      const start = m.index;
      const end = m.lastIndex;
      // Restrict to http/https only
      const urlText = m.raw || text.slice(start, end);
      const urlLower = urlText.toLowerCase();
      if (
        !(urlLower.startsWith("http://") || urlLower.startsWith("https://"))
      ) {
        continue;
      }
      // Skip if inside ignored regions
      if (isInSkips(skips, start, end)) {
        continue;
      }
      matches.push({ start, end, url: urlText });
    }
  }

  // Deduplicate overlapping by preferring earlier inserted (specials first)
  matches.sort((a, b) => a.start - b.start || a.end - b.end);
  const selected: Match[] = [];
  let lastEnd = -1;
  for (const m of matches) {
    if (m.start >= lastEnd) {
      selected.push(m);
      lastEnd = m.end;
    }
  }
  return selected;
}

export function getUrls(text: string): string[] {
  const urls = new Set<string>();
  for (const m of collectAllMatches(text)) {
    urls.add(m.url);
  }
  return Array.from(urls.values());
}

export function replaceUrlsAndIncompleteLinks(
  text: string,
  callback: (url: string) => string | undefined
): string {
  const matches = collectAllMatches(text);
  if (matches.length === 0) {
    return text;
  }

  let res = "";
  let pos = 0;
  for (const m of matches) {
    if (m.start > pos) {
      res += text.slice(pos, m.start);
    }
    const replacement = callback(m.url);
    res += replacement ?? text.slice(m.start, m.end);
    pos = m.end;
  }
  res += text.slice(pos);
  return res;
}
