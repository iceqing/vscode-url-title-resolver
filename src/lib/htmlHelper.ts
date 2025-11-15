import parse5 from "parse5";

export function getTitle(html: string): string | null {
  // Parse the HTML into a spec-compliant tree (entities decoded in text nodes)
  const document: any = parse5.parse(html);

  const titleNode = findFirstElementByTagName(document, "title");
  if (!titleNode) {
    return null;
  }

  const rawText = getTextContent(titleNode);
  const normalized = normalizeWhitespace(rawText);
  return normalized.length > 0 ? normalized : "";
}

function findFirstElementByTagName(root: any, tagName: string) {
  const queue = [root];
  while (queue.length > 0) {
    const node = queue.shift();
    if (node && typeof node === "object") {
      // parse5 default tree adapter uses tagName for elements, nodeName for node type (#text)
      if (node.tagName && node.tagName.toLowerCase() === tagName) {
        return node;
      }
      const children: any[] = node.childNodes || [];
      for (const c of children) {
        queue.push(c);
      }
    }
  }
  return null;
}

function getTextContent(node: any): string {
  let out = "";
  const stack: any[] = [node];
  while (stack.length > 0) {
    const n = stack.pop();
    if (!n) {
      continue;
    }
    if (n.nodeName === "#text" && typeof n.value === "string") {
      out += n.value;
    }
    const children: any[] = n.childNodes || [];
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push(children[i]);
    }
  }
  return out;
}

function normalizeWhitespace(s: string): string {
  return s.trim().replace(/[\s\r\n]+/g, " ");
}
