"use client";

import Link from "next/link";
import type { AiTeamAgent } from "@nexus/shared";
import { focusHref } from "@/lib/focus-business";
import { SlidePanel } from "../../kit/slide-panel";
import { Days, Facts, Figure, Picture, StateChip } from "./agent-card";
import { AgentIcon } from "./icons";
import { ago } from "./words";
import { worldStyle } from "./worlds";

/** One agent up close: what it does, what it never does, its figures and its latest work. */
export function AgentPanel({ agent, slug, business, at, onClose }: { agent: AiTeamAgent | null; slug: string; business: string; at: string; onClose: () => void }) {
  return (
    <SlidePanel open={agent !== null} title={agent?.name ?? ""} onClose={onClose}>
      {agent ? <AgentDetail agent={agent} slug={slug} business={business} at={at} /> : null}
    </SlidePanel>
  );
}

export function AgentDetail({ agent, slug, business, at }: { agent: AiTeamAgent; slug: string; business: string; at: string }) {
  return (
    <div className={`ait-panel k-${agent.kind} is-${agent.state}`} style={worldStyle(slug)}>
      <header>
        <span className="ait-disc huge">
          <AgentIcon agent={agent.key} size={30} />
        </span>
        <div>
          <h2>{agent.name}</h2>
          <p>
            {agent.kind === "ai" ? "AI agent" : "Automatic worker"} of {business}
          </p>
        </div>
      </header>
      <div className="ait-panel-state">
        <StateChip agent={agent} />
        <p>{agent.why}</p>
      </div>
      <section>
        <h3>What it does</h3>
        <p>{agent.role}</p>
        <p className="ait-never">{agent.never}</p>
        <p className="ait-dim">
          {agent.rhythm}. {agent.model ? `Runs on ${agent.model}.` : "Follows fixed rules, with no AI model."}
        </p>
      </section>
      <section>
        <h3>Its work</h3>
        <Figure agent={agent} />
        <Days agent={agent} at={at} />
        {agent.picture ? <Picture picture={agent.picture} /> : null}
        <Facts facts={agent.facts} />
      </section>
      {agent.latest.length ? (
        <section>
          <h3>What it did last</h3>
          <ol className="ait-latest">
            {agent.latest.map((x, i) => (
              <li key={`${x.at}${i}`}>
                <time dateTime={x.at}>{ago(x.at, at)}</time>
                <span>{x.text}</span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      <Link className="ait-go" href={focusHref(agent.href, slug)}>
        Open its page
      </Link>
    </div>
  );
}
