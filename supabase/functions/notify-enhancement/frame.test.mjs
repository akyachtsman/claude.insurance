import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { esc, escLines } from "./escape.ts";
import { shell } from "./frame.ts";

test("the text version has every word, without tags", () => {
  const { text } = shell("New request", ["<b>Subject:</b> Roof", "<b>Details:</b><br>Raise it"]);
  assert.match(text, /^New request\n\nSubject: Roof\n\nDetails:\nRaise it\n\nHarborline · The Keep\nThis is an automated/);
  assert.doesNotMatch(text, /<|&/);
});

test("a link keeps its address in the text version", () => {
  const { text } = shell("T", ['Under <a href="https://example.com/#/a">Account settings</a>.']);
  assert.match(text, /Under Account settings \(https:\/\/example\.com\/#\/a\)\./);
});

test("words from a record that look like HTML stay words, in both versions", () => {
  const typed = '<b>5 > 4</b> & "x" &lt;';
  const { html, text } = shell("T", [esc(typed)]);
  assert.ok(text.includes(typed));
  assert.ok(html.includes("&lt;b&gt;5 &gt; 4&lt;/b&gt; &amp; &quot;x&quot; &amp;lt;"));
});

test("the title is escaped", () => {
  assert.ok(shell("<i>a</i>", []).html.includes("&lt;i&gt;a&lt;/i&gt;"));
});

test("both versions are sent", () => {
  const mail = readFileSync(new URL("./mail.ts", import.meta.url), "utf8");
  assert.match(mail, /sendMail\(\{[^}]*\{[^}]*\}[^}]*\bhtml: body\.html\b[^}]*\btext: body\.text\b/);
});

test("a message typed on several lines keeps them, in both versions", () => {
  const { html, text } = shell("T", [`<b>Details:</b><br>${escLines("Raise it.\r\nTo <$1M>\nplease")}`]);
  assert.match(html, /Raise it\.<br>To &lt;\$1M&gt;<br>please/);
  assert.match(text, /Details:\nRaise it\.\nTo <\$1M>\nplease/);
});
