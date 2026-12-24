import Link from "next/link";
import { AI_CREWS, AI_TEAM_DAYS, type AiAgentKey, type AiTeam } from "@nexus/shared";
import { focusHref } from "@/lib/focus-business";
import { AgentCard } from "./agent-card";
import { Feed } from "./feed";
import { Stage } from "./stage";
import { count, CREW_LINE } from "./words";

/** One business's AI team: the picture, the four figures, then every agent by its crew beside the newest work. */
export function TeamView({ team, onOpen }: { team: AiTeam; onOpen: (key: AiAgentKey) => void }) {
  const { agents, working, recent, needsPerson } = team.totals;
  const figures: [number, string][] = [
    [agents, "AI agents and workers"],
    [working, "worked in the last 24 hours"],
    [recent, `pieces of work in ${AI_TEAM_DAYS} days`],
    [needsPerson, needsPerson === 1 ? "thing waiting for a person" : "things waiting for a person"],
  ];
  return (
    <>
      <section className="ait-hero" aria-labelledby="ait-headline">
        <div className="ait-hero-head">
          <h2 id="ait-headline">{team.headline}</h2>
          <ul className="ait-totals">
            {figures.map(([n, label]) => (
              <li key={label}>
                <strong data-countup>{count(n)}</strong> <span>{label}</span>
              </li>
            ))}
          </ul>
        </div>
        <Stage team={team} onOpen={onOpen} />
      </section>

      {team.wake ? <Wake wake={team.wake} slug={team.slug} /> : null}

      <div className="ait-body">
        <div className="ait-crews">
          {AI_CREWS.map((crew) => {
            const members = team.agents.filter((a) => a.crew === crew.key);
            if (!members.length) return null;
            return (
              <section key={crew.key} aria-labelledby={`ait-crew-${crew.key}`}>
                <header className="ait-crew-head">
                  <h2 id={`ait-crew-${crew.key}`}>{crew.name}</h2>
                  <p>{CREW_LINE[crew.key]}</p>
                </header>
                <div className="ait-cards">
                  {members.map((a) => (
                    <AgentCard key={a.key} agent={a} at={team.at} onOpen={() => onOpen(a.key)} />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
        <Feed team={team} onOpen={onOpen} />
      </div>
    </>
  );
}

/** What part of the team is waiting for, and the page where a person can give it. */
function Wake({ wake, slug }: { wake: NonNullable<AiTeam["wake"]>; slug: string }) {
  return (
    <aside className="ait-wake">
      <div>
        <h2>{wake.title}</h2>
        <p>{wake.text}</p>
      </div>
      <Link href={focusHref(wake.href, slug)}>Open Connections</Link>
    </aside>
  );
}
