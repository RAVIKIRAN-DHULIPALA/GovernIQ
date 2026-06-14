import Link from "next/link";
import {
  getOrganisation,
  getPortfolioSummary,
  getProducts
} from "@/lib/ontology";
import { getConfigService } from "@/lib/config/store";

// Config is runtime-editable; this page must always render fresh data.
export const dynamic = "force-dynamic";

export default async function PortfolioPage() {
  await getConfigService().ensureFresh();
  const org = getOrganisation();
  const products = getProducts();
  const summary = getPortfolioSummary();

  return (
    <>
      <p className="kicker rise" style={{ marginTop: 44 }}>
        {org.name} · {org.industry}
      </p>
      <h1 className="page-title rise" style={{ marginTop: 6 }}>
        AI Portfolio Compliance
      </h1>
      <p className="page-lede rise-2">
        Continuous ISO/IEC 42001 posture across {summary.total_products} AI
        products. Certification target: December 2026. Every assessment below
        is grounded in the indexed standard and written to the compliance
        ledger.
      </p>

      <div className="stat-band rise-2">
        <div className="stat">
          <div className="num">
            {org.aims_overall_readiness}
            <small>%</small>
          </div>
          <div className="label kicker">AIMS overall readiness</div>
        </div>
        <div className="stat">
          <div className="num">
            {summary.average_compliance_score}
            <small>%</small>
          </div>
          <div className="label kicker">Avg product score</div>
        </div>
        <div className="stat">
          <div className="num">{summary.products_below_50_percent}</div>
          <div className="label kicker">Products below 50%</div>
        </div>
        <div className="stat">
          <div className="num">{summary.in_production}</div>
          <div className="label kicker">In production</div>
        </div>
      </div>

      <section className="section rise-3">
        <div className="section-head">
          <h2>Product register</h2>
          <Link href="/assess" className="kicker" style={{ color: "var(--accent)" }}>
            Run new assessment →
          </Link>
        </div>
        <table className="ledger-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Product</th>
              <th>Category</th>
              <th>Stage</th>
              <th>3rd-party AI</th>
              <th style={{ textAlign: "right" }}>Score</th>
              <th>Critical gaps</th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.product_id}>
                <td className="mono">{p.product_id}</td>
                <td>
                  <strong>{p.name}</strong>
                  <div style={{ color: "var(--ink-soft)", fontSize: 13 }}>
                    {p.description}
                  </div>
                </td>
                <td>{p.category}</td>
                <td className="mono">{p.deployment_status}</td>
                <td className="mono">{p.third_party_ai ? "Yes" : "No"}</td>
                <td
                  className="mono"
                  style={{
                    textAlign: "right",
                    fontWeight: 600,
                    color:
                      p.compliance_status.overall_score >= 55
                        ? "var(--warn)"
                        : "var(--fail)"
                  }}
                >
                  {p.compliance_status.overall_score}%
                </td>
                <td style={{ fontSize: 13, color: "var(--ink-soft)" }}>
                  {p.compliance_status.critical_gaps.map((g) => (
                    <div key={g}>· {g}</div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Portfolio signals</h2>
        </div>
        <table className="ledger-table">
          <tbody>
            <tr>
              <td className="mono" style={{ width: 220 }}>
                MOST COMMON GAP
              </td>
              <td>{summary.most_common_gap}</td>
            </tr>
            <tr>
              <td className="mono">SECOND MOST COMMON</td>
              <td>{summary.second_most_common_gap}</td>
            </tr>
            <tr>
              <td className="mono">HIGHEST RISK PRODUCT</td>
              <td>{summary.highest_risk_product}</td>
            </tr>
            <tr>
              <td className="mono">MOST COMPLIANT</td>
              <td>{summary.most_compliant_product}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <p className="notice">
        Scores reflect the organisation&apos;s AIMS register (synthetic demo
        data). GovernIQ outputs are decision-support artifacts and require
        review by a qualified compliance professional.
      </p>
    </>
  );
}
