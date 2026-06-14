import { getControlCatalogue, getRiskTiers } from "@/lib/ontology";
import { getConfigService } from "@/lib/config/store";

// Config is runtime-editable; this page must always render fresh data.
export const dynamic = "force-dynamic";

export default async function ControlsPage() {
  await getConfigService().ensureFresh();
  const catalogue = getControlCatalogue();
  const tiers = getRiskTiers();

  return (
    <>
      <h1 className="page-title rise">Control Catalogue</h1>
      <p className="page-lede rise-2">
        ISO/IEC 42001 Annex A controls as modelled in the Fabric IQ semantic
        ontology. These are the only control IDs the agent chain may cite —
        anything outside this catalogue is rejected as hallucination.
      </p>

      <section className="section rise-3">
        <div className="section-head">
          <h2>Annex A controls ({catalogue.length})</h2>
        </div>
        <table className="ledger-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Control</th>
              <th>Domain</th>
              <th>Complexity</th>
              <th>Typical evidence</th>
            </tr>
          </thead>
          <tbody>
            {catalogue.map((c) => (
              <tr key={c.id}>
                <td className="mono" style={{ fontWeight: 600 }}>
                  {c.id}
                </td>
                <td style={{ fontWeight: 600 }}>{c.name}</td>
                <td>{c.domain}</td>
                <td className="mono">{c.complexity}</td>
                <td style={{ color: "var(--ink-soft)", fontSize: 13 }}>
                  {c.typical_evidence}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Risk tiers</h2>
        </div>
        <table className="ledger-table">
          <thead>
            <tr>
              <th>Tier</th>
              <th>Definition</th>
              <th>Mandatory controls</th>
              <th>Assessment frequency</th>
            </tr>
          </thead>
          <tbody>
            {tiers.map((t) => (
              <tr key={t.tier}>
                <td>
                  <span className={`pill tier-${t.tier}`}>{t.tier}</span>
                </td>
                <td style={{ maxWidth: 320 }}>{t.description}</td>
                <td className="mono" style={{ maxWidth: 260, fontSize: 12 }}>
                  {t.mandatory_controls.join(" · ")}
                </td>
                <td>{t.assessment_frequency}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
