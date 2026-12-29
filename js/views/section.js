// section.js — a hub section index (Residential / Commercial): intro + coverage grid.

import { el, mount } from "../dom.js";
import { coverageIcon } from "../icons.js";
import { enhance } from "../motion.js";
import { getCoverage, getSection, firstSentence } from "../content.js";
import { trustStrip, ctaBand, eyebrow, coverageCard } from "../components/ui.js";

export async function renderSection(id, alive) {
  const data = await getCoverage();
  if (!alive()) return;
  const section = getSection(data, id);
  if (!section) return mount(el("div", { class: "placeholder" }, [
    el("h1", { class: "placeholder__title", text: "Section not found" }),
  ]));

  const view = el("div", {}, [
    el("section", { class: "band band--tint band--tight" }, [
      el("div", { class: "container" }, [
        el("div", { class: "reveal" }, [
          eyebrow(`${section.label} insurance`, section.id === "residential" ? "home" : "briefcase"),
          el("h1", { class: "display display-5xl u-mt-sm", text: `${section.label} coverage` }),
          el("p", { class: "lede u-mt-md", text: section.blurb }),
        ]),
      ]),
    ]),
    el("section", { class: "band band--surface band--tight" }, [
      el("div", { class: "container" }, [
        el("h2", { class: "visually-hidden", text: `What ${section.label.toLowerCase()} insurance includes` }),
        el("div", { class: "card-grid card-grid--3 reveal-stagger" },
          section.topics.map((topic) =>
            coverageCard({
              href: `#/coverage/${topic.id}`, iconName: coverageIcon(topic.id), large: true,
              title: topic.title, blurb: firstSentence(topic.definition), more: "Learn more",
            })
          )
        ),
      ]),
    ]),
    el("section", { class: "band band--tight" }, [el("div", { class: "container" }, [trustStrip()])]),
    ctaBand({
      title: "Ready to see what you need?",
      body: "Answer a few questions and get a personalized summary to share with a broker.",
      cta: "Find what coverage I need",
      href: `#/qualify?domain=${section.id}`,
    }),
  ]);
  mount(view);
  enhance();
}
