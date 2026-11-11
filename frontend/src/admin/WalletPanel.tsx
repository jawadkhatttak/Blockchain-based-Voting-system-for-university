import { Alert, Badge, Button, Hash } from "../components/ui.tsx";
import { config } from "../config.ts";
import { useAdmin } from "./AdminContext.tsx";

/** Compact MetaMask status used on admin pages that send transactions. */
export function WalletPanel() {
  const { wallet } = useAdmin();
  if (!wallet.available) {
    return <Alert tone="warning" title="MetaMask not found">Install MetaMask to sign election transactions. Everything else on this page still works.</Alert>;
  }
  return (
    <div className="card">
      <div className="card-body row-between" style={{ padding: "12px 16px" }}>
        <div className="row">
          <span className="label">Admin wallet</span>
          {wallet.address ? (
            <>
              <Hash value={wallet.address} head={6} tail={4} />
              {wallet.isOwner === true && <Badge tone="success">Election owner</Badge>}
              {wallet.isOwner === false && <Badge tone="danger">Not the owner</Badge>}
            </>
          ) : (
            <span className="muted small">Not connected · {config.chainName}</span>
          )}
        </div>
        {!wallet.address && <Button size="sm" variant="primary" onClick={wallet.connect} loading={wallet.connecting}>Connect MetaMask</Button>}
      </div>
      {wallet.error && <div style={{ padding: "0 16px 12px" }}><Alert tone="danger">{wallet.error}</Alert></div>}
      {wallet.isOwner === false && (
        <div style={{ padding: "0 16px 12px" }}>
          <Alert tone="warning">This account can't manage the election. Switch MetaMask to the account that deployed the contract.</Alert>
        </div>
      )}
    </div>
  );
}
