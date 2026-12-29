// Tiny zero-dependency syntax highlighter for SFGN v1.0 + opaque """anim / """csv blocks.

function esc(s) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function span(cls, text) {
  return `<span class="tok-${cls}">${esc(text)}</span>`;
}

function highlightAnimLine(line) {
  const lead = line.match(/^\s*/)[0];
  const rest = line.slice(lead.length);
  if (!rest) return esc(lead);
  if (rest.startsWith("#") || rest.startsWith("//")) {
    return esc(lead) + span("comment", rest);
  }

  let out = esc(lead);
  // Tokenize anim keywords, strings, hex colors, arrows, @easing, numbers, ranges.
  const re = /("(?:\\.|[^"\\])*")|(#[0-9a-fA-F]{3,8}\b)|(->|\.\.|@|:)|\b(seq|par|at|travel|along|during|bind|tick|cue|pause)\b|\b(linear|in_out|inout|out_cubic|in_cubic|spring|step|hold)\b|(\+?\d+(?:\.\d+)?s?\b|0x[0-9a-fA-F_]+|0b[01_]+)/g;
  let last = 0;
  let m;
  while ((m = re.exec(rest)) !== null) {
    if (m.index > last) out += esc(rest.slice(last, m.index));
    if (m[1]) out += span("str", m[1]);
    else if (m[2]) out += `<span class="tok-color" style="border-bottom-color:${esc(m[2])}">${esc(m[2])}</span>`;
    else if (m[3]) out += span("op", m[3]);
    else if (m[4]) out += span("kw", m[4]);
    else if (m[5]) out += span("ease", m[5]);
    else if (m[6]) out += span("num", m[6]);
    last = re.lastIndex;
  }
  if (last < rest.length) out += esc(rest.slice(last));
  return out;
}

function highlightCsvLine(line, isHeader) {
  if (line.trim().startsWith("#")) return span("comment", line);
  const parts = line.split(",");
  return parts
    .map((p) => {
      if (isHeader) return span("key", p);
      const t = p.trim();
      if (/^(?:[-+]?\d+(?:\.\d+)?|0x[0-9a-fA-F_]+|0b[01_]+)$/.test(t)) return span("num", p);
      return span("str", p);
    })
    .join(span("op", ","));
}

function highlightSfgnLine(line) {
  const lead = line.match(/^\s*/)[0];
  const rest = line.slice(lead.length);
  if (!rest) return esc(lead);
  if (rest.startsWith("#")) return esc(lead) + span("comment", rest);

  let out = esc(lead);
  // Node header or root `>:`
  if (lead.length === 0 && rest.startsWith(">:")) {
    return span("op", ">:") + esc(rest.slice(2));
  }

  // Highlight SFGN tokens: portals, quoted strings/keys, ordinals, operators, literals, hex colors.
  const re = /(<"(?:\\.|[^"\\])*")|("(?:\\.|[^"\\])*")(\s*:)?|(#[0-9]+\b)|(>>|>|\[|\]|,)|(\b(?:true|false|null)\b)|([-+]?\d+(?:\.\d+)?\b|0x[0-9a-fA-F_]+|0b[01_]+)/g;
  let last = 0;
  let m;
  while ((m = re.exec(rest)) !== null) {
    if (m.index > last) out += esc(rest.slice(last, m.index));
    if (m[1]) {
      out += span("portal", m[1]);
    } else if (m[2]) {
      const inner = m[2];
      const colon = m[3] || "";
      if (colon) {
        out += span("key", inner) + span("op", colon);
      } else if (/^"#[0-9a-fA-F]{3,8}"$/.test(inner)) {
        const hex = inner.slice(1, -1);
        out += `<span class="tok-color" style="border-bottom-color:${esc(hex)}">${esc(inner)}</span>`;
      } else {
        out += span("str", inner);
      }
    } else if (m[4]) {
      out += span("ord", m[4]);
    } else if (m[5]) {
      out += span("op", m[5]);
    } else if (m[6]) {
      out += span("kw", m[6]);
    } else if (m[7]) {
      out += span("num", m[7]);
    }
    last = re.lastIndex;
  }
  if (last < rest.length) out += esc(rest.slice(last));
  return out;
}

export function highlightSfgn(source) {
  const lines = source.split("\n");
  let blockTag = null;
  let csvFirst = false;

  return (
    lines
      .map((line) => {
        if (blockTag !== null) {
          if (/^\s*"""\s*$/.test(line)) {
            blockTag = null;
            return span("fence", line);
          }
          if (blockTag === "anim") return highlightAnimLine(line);
          if (blockTag === "csv") {
            const res = highlightCsvLine(line, csvFirst);
            if (line.trim() && !line.trim().startsWith("#")) csvFirst = false;
            return res;
          }
          return span("str", line);
        }

        const fenceMatch = line.match(/^(.*?)("""([a-zA-Z0-9_-]*)\s*)$/);
        if (fenceMatch) {
          blockTag = fenceMatch[3] || "text";
          csvFirst = blockTag === "csv";
          return highlightSfgnLine(fenceMatch[1]) + span("fence", fenceMatch[2]);
        }

        return highlightSfgnLine(line);
      })
      .join("\n") + (source.endsWith("\n") ? " " : "")
  );
}
