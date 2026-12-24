import type { AiAgentKey, AiTeam } from "@nexus/shared";
import { AgentIcon } from "./icons";
import { ago } from "./words";

/** The newest work of the whole team, in one list. */
export function Feed({ team, onOpen }: { team: AiTeam; onOpen: (key: AiAgentKey) => void }) {
  const kind = new Map(team.agents.map((a) => [a.key, a.kind]));
  return (
    <section className="ait-feed" aria-labelledby="ait-feed-title">
      <h2 id="ait-feed-title">What they did last</h2>
      {team.feed.length ? (
        <ol>
          {team.feed.map((line, i) => (
            <li key={`${line.at}${line.agent}${i}`} className={`k-${kind.get(line.agent) ?? "ai"}`}>
              <button type="button" className="ait-disc" aria-label={`Open ${line.name}`} onClick={() => onOpen(line.agent)}>
                <AgentIcon agent={line.agent} size={16} />
              </button>
              <p>
                <strong>{line.name}</strong> <time dateTime={line.at}>{ago(line.at, team.at)}</time>
                <span>{line.text}</span>
              </p>
            </li>
          ))}
        </ol>
      ) : (
        <p className="ait-dim">Nothing yet. The first piece of work any of them does shows here.</p>
      )}
    </section>
  );
}
