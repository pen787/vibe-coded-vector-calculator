import katex from "katex";
import { useMemo } from "react";

interface MathTexProps {
  tex: string | null;
  fallback: string;
  className?: string;
  block?: boolean;
}

/** Renders a trusted, KaTeX-generated HTML string from a mathjs TeX string. */
export function MathTex({ tex, fallback, className, block = false }: MathTexProps) {
  const html = useMemo(() => {
    if (!tex) return null;
    try {
      return katex.renderToString(tex, {
        throwOnError: true,
        strict: "ignore",
        trust: false,
        displayMode: block,
        output: "html",
      });
    } catch {
      return null;
    }
  }, [tex, block]);

  if (!html) {
    return <code className={`math-fallback ${className ?? ""}`}>{fallback}</code>;
  }
  return (
    <span
      className={`math-tex ${className ?? ""}`}
      // KaTeX escapes all user-provided content; trust is disabled above.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
