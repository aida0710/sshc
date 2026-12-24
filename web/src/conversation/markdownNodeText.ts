import type { ExtraProps } from "react-markdown";

export type MarkdownElement = NonNullable<ExtraProps["node"]>;
type MarkdownNode = MarkdownElement | MarkdownElement["children"][number];

// markdownNodeText は、Markdown の1つの要素の中の文を、飾りを除いてつないだものである。
export function markdownNodeText(node: MarkdownNode): string {
  if (node.type === "text") return node.value;
  return "children" in node ? node.children.map(markdownNodeText).join("") : "";
}
