import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Contract, type JsonRpcSigner } from "ethers";
import { useAuth } from "../auth/AuthContext.tsx";
import { useAsync, type AsyncState } from "../hooks/useAsync.ts";
import { backend } from "../lib/api.ts";
import type { AdminOverview, ElectionResponse } from "../lib/types.ts";
import { ADMIN_ABI, connectWallet, describeTxError, hasWallet, votingContract } from "../lib/wallet.ts";

interface WalletState {
  address: string | null;
  signer: JsonRpcSigner | null;
  isOwner: boolean | null;
  connecting: boolean;
  error: string | null;
}

interface AdminValue {
  token: string;
  election: AsyncState<ElectionResponse>;
  overview: AsyncState<AdminOverview>;
  wallet: WalletState & { available: boolean; connect(): Promise<void>; contract(): Contract };
  /** Reload election + overview now and again after the backend's chain cache expires. */
  refresh(): void;
}

const Ctx = createContext<AdminValue | null>(null);

export function AdminProvider({ children }: { children: ReactNode }) {
  const { admin } = useAuth();
  const token = admin!.token;
  const election = useAsync(() => backend.get<ElectionResponse>("/api/election"), [], 20_000);
  const overview = useAsync(() => backend.get<AdminOverview>("/api/admin/overview", token), [token], 20_000);
  const [wallet, setWallet] = useState<WalletState>({ address: null, signer: null, isOwner: null, connecting: false, error: null });
  const contractAddress = election.data?.onchain.contractAddress;

  const connect = useCallback(async () => {
    setWallet((w) => ({ ...w, connecting: true, error: null }));
    try {
      const { signer, address } = await connectWallet();
      setWallet({ address, signer, isOwner: null, connecting: false, error: null });
    } catch (err) {
      setWallet((w) => ({ ...w, connecting: false, error: describeTxError(err) }));
    }
  }, []);

  // Check ownership whenever the wallet or contract changes.
  useEffect(() => {
    if (!wallet.signer || !contractAddress) return;
    let stale = false;
    new Contract(contractAddress, ADMIN_ABI, wallet.signer).owner().then(
      (owner: string) => !stale && setWallet((w) => ({ ...w, isOwner: owner.toLowerCase() === w.address?.toLowerCase() })),
      () => !stale && setWallet((w) => ({ ...w, isOwner: null, error: "Couldn't read the contract owner. Is MetaMask on the right network?" }))
    );
    return () => void (stale = true);
  }, [wallet.signer, wallet.address, contractAddress]);

  // Reset when the user switches account or network in MetaMask.
  useEffect(() => {
    const eth = window.ethereum;
    if (!eth?.on) return;
    const reset = () => setWallet({ address: null, signer: null, isOwner: null, connecting: false, error: null });
    eth.on("accountsChanged", reset);
    eth.on("chainChanged", reset);
    return () => {
      eth.removeListener?.("accountsChanged", reset);
      eth.removeListener?.("chainChanged", reset);
    };
  }, []);

  const refresh = useCallback(() => {
    election.reload();
    overview.reload();
    // The backend caches chain reads for a few seconds.
    window.setTimeout(() => { election.reload(); overview.reload(); }, 6000);
  }, [election.reload, overview.reload]);

  const value = useMemo<AdminValue>(
    () => ({
      token,
      election,
      overview,
      refresh,
      wallet: {
        ...wallet,
        available: hasWallet(),
        connect,
        contract() {
          if (!wallet.signer || !contractAddress) throw new Error("Connect MetaMask first.");
          return votingContract(contractAddress, wallet.signer);
        }
      }
    }),
    [token, election, overview, refresh, wallet, connect, contractAddress]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAdmin(): AdminValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAdmin must be used inside <AdminProvider>");
  return v;
}
