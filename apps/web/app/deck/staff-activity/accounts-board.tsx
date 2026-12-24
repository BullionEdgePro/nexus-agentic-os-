import type { StaffAccount, StaffAccounts } from "@nexus/shared";
import { BusinessLogo } from "../../dashboard/business-brand";
import { Mark, providerIcon, StaffIcon } from "./icons";
import { accountState, ago, BY_NEED, historySaid, many, phone, PROVIDER, reach } from "./words";

/** Every connected account: working or not, what to do, and how far back its chats go. What needs somebody comes first. */
export function AccountsBoard({ board, logos }: { board: StaffAccounts; logos: boolean }) {
  return (
    <section className="stf-accounts" aria-labelledby="stf-accounts-title">
      <h2 id="stf-accounts-title">Connected accounts</h2>
      {board.accounts.length ? (
        <ul>
          {[...board.accounts].sort(BY_NEED).map((a) => (
            <Account key={a.id} a={a} at={board.at} logo={logos} />
          ))}
        </ul>
      ) : (
        <p className="ait-dim">No account is connected yet. Each person connects their own under Connections in Nexus.</p>
      )}
      {board.without.length ? (
        <div className="stf-without">
          <h3>
            <Mark mark="none" /> {many(board.without.length, "person has", "people have")} nothing connected
          </h3>
          <p>{board.without.map((w) => w.name).join(", ")}. Nexus cannot see their chats until they connect their WhatsApp.</p>
        </div>
      ) : null}
    </section>
  );
}

export function Account({ a, at, logo = false }: { a: StaffAccount; at: string; logo?: boolean }) {
  const state = accountState(a);
  const history = historySaid(a);
  return (
    <li className={`stf-account is-${state.mark}`}>
      <header>
        <span className="ait-disc">
          <StaffIcon icon={providerIcon(a.provider)} size={18} />
        </span>
        <div>
          <h3>{a.person?.name ?? a.businessName}</h3>
          <p>
            {PROVIDER[a.provider] ?? a.provider}
            {a.name ? `, ${phone(a.name)}` : ""}
          </p>
        </div>
        {logo ? <BusinessLogo slug={a.businessSlug} size={22} /> : null}
      </header>
      <p className="stf-state">
        <Mark mark={state.mark} /> <strong>{state.word}</strong>
      </p>
      {state.why ? <p>{state.why}</p> : null}
      {state.fix ? <p className="stf-fix">{state.fix}</p> : null}
      <dl>
        <div>
          <dt>Last message in</dt>
          <dd>{a.lastInAt ? ago(a.lastInAt, at) : "None yet"}</dd>
        </div>
        <div>
          <dt>Last reply out</dt>
          <dd>{a.lastOutAt ? ago(a.lastOutAt, at) : "None yet"}</dd>
        </div>
      </dl>
      <Reach a={a} at={at} />
      <p className={history.missing ? "is-missing" : undefined}>{history.text}</p>
    </li>
  );
}

function Reach({ a, at }: { a: StaffAccount; at: string }) {
  const { from, connected } = reach(a, at);
  return (
    <div className="stf-reach">
      <div className="track" aria-hidden="true">
        {from === null ? null : <i style={{ left: `${from * 100}%` }} />}
        <b style={{ left: `${connected * 100}%` }} />
      </div>
      <p aria-hidden="true">
        <span>6 months ago</span>
        <span>Today</span>
      </p>
    </div>
  );
}
