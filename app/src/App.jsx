import { useCallback, useEffect, useMemo, useState } from "react";
import abi from "./deworkAbi/dework.json";
import "./App.css";

// Contract configuration comes from Vite environment variables or browser storage.
const DEFAULT_CONTRACT_ADDRESS = import.meta.env.VITE_DEWORK_ADDRESS || "";
const JOB_STATUSES = ["Open", "In progress", "Completed", "Closed", "Cancelled"];

function valueOf(tuple, key, index) {
  // Read both named and positional ABI values returned by ethers.
  return tuple?.[key] ?? tuple?.[index];
}

function shortAddress(value) {
  return value ? `${value.slice(0, 6)}...${value.slice(-4)}` : "";
}

function formatEther(value) {
  // Convert Wei without floating-point loss and omit insignificant decimals.
  try {
    const wei = BigInt(value ?? 0);
    const whole = wei / 10n ** 18n;
    const rawFraction = (wei % 10n ** 18n).toString().padStart(18, "0");
    const firstNonZero = rawFraction.search(/[1-9]/);
    const precision = firstNonZero < 0 ? 0 : Math.min(18, Math.max(6, firstNonZero + 4));
    const fraction = rawFraction.slice(0, precision).replace(/0+$/, "");
    return `${whole.toLocaleString()}${fraction ? `.${fraction}` : ""} ETH`;
  } catch {
    return "0 ETH";
  }
}

function parseEther(value) {
  // Parse ETH text strictly and convert it to an exact Wei bigint.
  const [whole, fraction = ""] = value.split(".");
  if (!/^\d+$/.test(whole) || !/^\d{0,18}$/.test(fraction)) {
    throw new Error("Enter an ETH amount with no more than 18 decimal places.");
  }
  return BigInt(whole) * 10n ** 18n + BigInt(fraction.padEnd(18, "0") || "0");
}

function isAddress(value) {
  return /^0x[a-fA-F0-9]{40}$/.test(value);
}

function formatDate(timestamp) {
  const date = new Date(Number(timestamp) * 1000);
  return Number.isNaN(date.getTime())
    ? "Unknown deadline"
    : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function getErrorMessage(error) {
  if (error?.code === "INSUFFICIENT_FUNDS") return "Your wallet does not have enough ETH for this transaction.";

  const message =
    error?.shortMessage ||
    error?.reason ||
    error?.info?.error?.message ||
    error?.message ||
    "Something went wrong. Please try again.";
  const normalized = message.toLowerCase();

  if (normalized.includes("at least one account") || normalized.includes("no wallet account")) {
    return "This wallet has no available account. Create or unlock an account, then try again.";
  }
  if (error?.code === 4001) return "The wallet request was rejected.";
  if (normalized.includes("only a getter") || normalized.includes("another ethereum wallet")) {
    return "Multiple wallet extensions are conflicting. Select a listed wallet, or disable other wallet extensions and reload.";
  }
  if (normalized.includes("alreadyregisteredasfreelancer")) return "This wallet already has a freelancer profile.";
  if (normalized.includes("alreadyregisteredasemployer")) return "This wallet already has an employer profile.";
  if (normalized.includes("notregisteredfreelancer")) return "Register a freelancer profile before applying.";
  if (normalized.includes("alreadyapplied")) return "You have already applied to this listing.";
  if (normalized.includes("unauthourizedemployer")) return "Only the employer who created this listing can do that.";
  if (normalized.includes("invalidjobstatus") || normalized.includes("jobnotopen")) {
    return "This listing is no longer in a state that allows this action.";
  }
  if (normalized.includes("incorrectjobcreationfee")) {
    return "The escrow amount must exactly match the listing's fixed price.";
  }
  if (normalized.includes("not enough funds") || normalized.includes("insufficient funds")) {
    return "Your wallet does not have enough ETH for this transaction.";
  }

  return message;
}

function App() {
  // Keep wallet, contract, profile, and marketplace state in this component.
  const [wallets, setWallets] = useState([]);
  const [selectedWalletId, setSelectedWalletId] = useState("");
  const [walletProvider, setWalletProvider] = useState(null);
  const [address, setAddress] = useState("");
  const [chainId, setChainId] = useState("");
  const [contractAddress, setContractAddress] = useState(
    () => window.localStorage.getItem("dework-contract-address") || DEFAULT_CONTRACT_ADDRESS,
  );
  const [contract, setContract] = useState(null);
  const [freelancer, setFreelancer] = useState(null);
  const [employer, setEmployer] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [employerBalance, setEmployerBalance] = useState(0n);
  const [withdrawableBalance, setWithdrawableBalance] = useState(0n);
  const [activeView, setActiveView] = useState("marketplace");
  const [isLoading, setIsLoading] = useState(false);
  const [pendingAction, setPendingAction] = useState("");
  const [notice, setNotice] = useState(null);

  const myApplications = useMemo(
    () =>
      jobs.filter((job) =>
        job.applications.some(
          (profile) => String(valueOf(profile, "wallet", 2)).toLowerCase() === address.toLowerCase(),
        ),
      ),
    [address, jobs],
  );

  useEffect(() => {
    // Discover EIP-6963 wallets and fall back to the legacy injected provider.
    const announced = new Map();
    let fallbackTimer;

    const announceWallet = (event) => {
      const wallet = event.detail;
      if (!wallet?.info?.uuid || !wallet.provider) return;
      announced.set(wallet.info.uuid, wallet);
      setWallets(Array.from(announced.values()));
      setSelectedWalletId((current) => current || wallet.info.uuid);
    };

    window.addEventListener("eip6963:announceProvider", announceWallet);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    fallbackTimer = window.setTimeout(() => {
      if (announced.size || !window.ethereum) return;
      const wallet = {
        info: {
          uuid: "injected",
          name: window.ethereum.isMetaMask ? "MetaMask (injected)" : "Injected wallet",
        },
        provider: window.ethereum,
      };
      setWallets([wallet]);
      setSelectedWalletId(wallet.info.uuid);
    }, 350);

    return () => {
      window.removeEventListener("eip6963:announceProvider", announceWallet);
      window.clearTimeout(fallbackTimer);
    };
  }, []);

  const loadDashboard = useCallback(async (activeContract, activeAddress, provider) => {
    // Reload profiles, balances, and every marketplace listing after connection.
    setIsLoading(true);
    try {
      const [registeredFreelancer, registeredEmployer, balance] = await Promise.all([
        activeContract.isRegisteredFreelancer(activeAddress),
        activeContract.isRegisteredEmployer(activeAddress),
        provider.getBalance(activeAddress),
      ]);

      let freelancerProfile = null;
      let employerProfile = null;
      let held = 0n;
      let withdrawable = 0n;

      if (registeredFreelancer) {
        const id = await activeContract.freelancerAddressToId(activeAddress);
        freelancerProfile = await activeContract.getFreelancerProfile(id);
      }

      if (registeredEmployer) {
        const id = await activeContract.employerAddressToId(activeAddress);
        const profile = await activeContract.employerProfiles(id);
        employerProfile = {
          id,
          name: valueOf(profile, "name", 1),
          isHiring: valueOf(profile, "isHiring", 3),
        };
        [held, withdrawable] = await Promise.all([
          activeContract.employerBalance(id),
          activeContract.withdrablefunds(id),
        ]);
      }

      const employerCount = Number(await activeContract.getNumberOfRegisteredEmployers());
      const employerRows = await Promise.all(
        Array.from({ length: employerCount }, async (_, index) => {
          const [profile, listings] = await Promise.all([
            activeContract.employerProfiles(index),
            activeContract.getJobList(index),
          ]);
          return listings.map((listing) => ({
            employerId: BigInt(index),
            employerName: valueOf(profile, "name", 1),
            employerAddress: valueOf(profile, "wallet", 2),
            id: valueOf(listing, "id", 0),
            title: valueOf(listing, "title", 1),
            description: valueOf(listing, "description", 2),
            deadline: valueOf(listing, "deadlineTimestamp", 3),
            price: valueOf(listing, "fixedPriceInWei", 4),
            hiredFreelancerId: valueOf(listing, "hiredFreelancerId", 5),
            isPaid: valueOf(listing, "isPaid", 6),
            status: Number(valueOf(listing, "status", 7)),
            applications: valueOf(listing, "applicationLists", 8) || [],
          }));
        }),
      );

      setFreelancer(freelancerProfile);
      setEmployer(employerProfile);
      setEmployerBalance(held);
      setWithdrawableBalance(withdrawable);
      setJobs(employerRows.flat());
      setAddress(activeAddress);
      setContract(activeContract);
      setNotice({
        type: "success",
        text: `Wallet connected. ${formatEther(balance)} available in your account.`,
      });
    } finally {
      setIsLoading(false);
    }
  }, []);

  const connectWallet = useCallback(async () => {
    // Validate the contract and network, then connect the selected wallet.
    setNotice(null);
    const wallet = wallets.find(({ info }) => info.uuid === selectedWalletId);
    if (!wallet) {
      setNotice({ type: "error", text: "No wallet detected. Enable a wallet extension and reload." });
      return;
    }
    if (!isAddress(contractAddress)) {
      setNotice({ type: "error", text: "Enter a valid deployed Dework contract address first." });
      return;
    }

    setIsLoading(true);
    try {
      const { ethers } = await import("ethers");
      const provider = new ethers.BrowserProvider(wallet.provider);
      const signer = await provider.getSigner();
      const account = await signer.getAddress();
      const code = await provider.getCode(contractAddress);
      if (code === "0x") {
        throw new Error("No contract was found at this address on the wallet's current network.");
      }
      const network = await provider.getNetwork();
      const activeContract = new ethers.Contract(contractAddress, abi, signer);
      setWalletProvider(wallet.provider);
      setChainId(network.chainId.toString());
      setNotice({ type: "success", text: "Wallet connected. Loading marketplace..." });
      await loadDashboard(activeContract, account, provider);
    } catch (error) {
      setNotice({ type: "error", text: getErrorMessage(error) });
      setIsLoading(false);
    }
  }, [contractAddress, loadDashboard, selectedWalletId, wallets]);

  useEffect(() => {
    if (!walletProvider) return undefined;

    const handleAccountsChanged = (accounts) => {
      if (!accounts.length) {
        setAddress("");
        setContract(null);
        setFreelancer(null);
        setEmployer(null);
        setJobs([]);
        setNotice({ type: "error", text: "Wallet disconnected. Connect an account to continue." });
        return;
      }
      connectWallet();
    };
    const handleChainChanged = () => window.location.reload();

    walletProvider.on?.("accountsChanged", handleAccountsChanged);
    walletProvider.on?.("chainChanged", handleChainChanged);
    return () => {
      walletProvider.removeListener?.("accountsChanged", handleAccountsChanged);
      walletProvider.removeListener?.("chainChanged", handleChainChanged);
    };
  }, [walletProvider, connectWallet]);

  async function performTransaction(label, createTransaction) {
    if (!contract) {
      setNotice({ type: "error", text: "Connect a wallet to the deployed contract first." });
      return;
    }
    setPendingAction(label);
    setNotice({ type: "pending", text: `${label} — confirm the transaction in your wallet.` });
    try {
      const { ethers } = await import("ethers");
      const transaction = await createTransaction();
      setNotice({ type: "pending", text: `${label} — transaction submitted. Waiting for confirmation...` });
      await transaction.wait();
      const provider = new ethers.BrowserProvider(walletProvider);
      const signer = await provider.getSigner();
      const activeContract = new ethers.Contract(contractAddress, abi, signer);
      await loadDashboard(activeContract, await signer.getAddress(), provider);
      setNotice({ type: "success", text: `${label} confirmed successfully.` });
    } catch (error) {
      setNotice({ type: "error", text: getErrorMessage(error) });
    } finally {
      setPendingAction("");
    }
  }

  async function submitRegistration(event, role) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name") || "").trim();
    if (!name) {
      setNotice({ type: "error", text: "Enter a name before creating your profile." });
      return;
    }
    const form = event.currentTarget;
    if (role === "freelancer") {
      const experience = Number(fields.get("experience"));
      if (!Number.isInteger(experience) || experience < 0 || experience > 255) {
        setNotice({ type: "error", text: "Experience must be a whole number from 0 to 255 years." });
        return;
      }
      const rate = String(fields.get("rate") || "");
      if (!/^\d+(\.\d{1,18})?$/.test(rate) || Number(rate) <= 0) {
        setNotice({ type: "error", text: "Enter a valid hourly rate in ETH." });
        return;
      }
      await performTransaction("Register freelancer", () =>
        contract.registerFreelancerProfile(name, experience, parseEther(rate)),
      );
    } else {
      await performTransaction("Register employer", () => contract.registerEmployerProfile(name));
    }
    form.reset();
  }

  async function submitJob(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(event.currentTarget);
    const title = String(fields.get("title") || "").trim();
    const description = String(fields.get("description") || "").trim();
    const price = String(fields.get("price") || "");
    const deadlineDays = Number(fields.get("deadline"));
    if (!title || !description) {
      setNotice({ type: "error", text: "Add both a title and description for the listing." });
      return;
    }
    if (!/^\d+(\.\d{1,18})?$/.test(price) || Number(price) <= 0) {
      setNotice({ type: "error", text: "Enter a valid escrow budget in ETH." });
      return;
    }
    if (!Number.isInteger(deadlineDays) || deadlineDays < 1) {
      setNotice({ type: "error", text: "The deadline must be at least one full day from now." });
      return;
    }

    const value = parseEther(price);
    const deadlineSeconds = BigInt(deadlineDays) * 24n * 60n * 60n;
    const employerId = valueOf(employer, "id", 0);
    await performTransaction("Publish listing and fund escrow", () =>
      contract.createJobListing(
        employerId,
        { title, description, deadlineTimestamp: deadlineSeconds, fixedPriceInWei: value },
        { value },
      ),
    );
    form.reset();
  }

  function applyForJob(job) {
    return performTransaction("Apply for listing", () => contract.applyForJob(job.employerId, job.id));
  }

  function createJobAction(label, action) {
    return () => performTransaction(label, action);
  }

  const ownListing = (job) =>
    employer && String(job.employerId) === String(valueOf(employer, "id", 0));
  const appliedTo = (job) =>
    job.applications.some(
      (profile) => String(valueOf(profile, "wallet", 2)).toLowerCase() === address.toLowerCase(),
    );

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" onClick={() => setActiveView("marketplace")}>
          <span className="brand-mark">d</span>
          <span>dework<span className="brand-dot">.</span></span>
        </a>
        <nav className="main-nav" aria-label="Main navigation">
          <button className={activeView === "marketplace" ? "nav-link active" : "nav-link"} onClick={() => setActiveView("marketplace")}>Marketplace</button>
          <button className={activeView === "dashboard" ? "nav-link active" : "nav-link"} onClick={() => setActiveView("dashboard")}>Workspace</button>
        </nav>
        <div className="wallet-controls">
          {wallets.length > 1 && (
            <select
              aria-label="Choose wallet"
              className="wallet-select"
              value={selectedWalletId}
              onChange={(event) => {
                setSelectedWalletId(event.target.value);
                setWalletProvider(null);
                setAddress("");
                setContract(null);
                setFreelancer(null);
                setEmployer(null);
                setJobs([]);
                setNotice(null);
              }}
            >
              {wallets.map(({ info }) => <option key={info.uuid} value={info.uuid}>{info.name}</option>)}
            </select>
          )}
          {address ? (
            <button className="wallet-connected" onClick={connectWallet} title={`Chain ${chainId}`}>
              <span className="connection-dot" />{shortAddress(address)}
            </button>
          ) : (
            <button className="button button-primary button-small" onClick={connectWallet} disabled={isLoading}>
              {isLoading ? "Connecting..." : "Connect wallet"}
            </button>
          )}
        </div>
      </header>

      <main>
        <section className="contract-config">
          <span className="config-label">CONTRACT</span>
          <input
            aria-label="Dework contract address"
            value={contractAddress}
            onChange={(event) => {
              const nextAddress = event.target.value.trim();
              setContractAddress(nextAddress);
              window.localStorage.setItem("dework-contract-address", nextAddress);
            }}
            spellCheck="false"
            placeholder="Deployed contract address"
          />
          {address && <span className="chain-label">Chain {chainId}</span>}
          <button className="text-button" onClick={connectWallet} disabled={isLoading}>
            {contract ? "Reconnect" : "Connect"}
          </button>
        </section>

        {notice && (
          <div className={`notice notice-${notice.type}`} role={notice.type === "error" ? "alert" : "status"}>
            <span>{notice.text}</span>
            {notice.type === "error" && <button className="notice-close" aria-label="Dismiss message" onClick={() => setNotice(null)}>×</button>}
          </div>
        )}

        {activeView === "marketplace" ? (
          <>
            <section className="hero">
              <div className="hero-copy">
                <span className="eyebrow"><span className="eyebrow-dot" /> ON-CHAIN FREELANCE MARKETPLACE</span>
                <h1>Good work deserves<br /><span>good people.</span></h1>
                <p>Find meaningful work, meet talented people, and keep every payment secured on-chain.</p>
                <div className="hero-actions">
                  <button className="button button-primary" onClick={() => setActiveView("dashboard")}>Get started <span aria-hidden="true">↗</span></button>
                  <a className="hero-secondary" href="#open-listings">Explore listings <span aria-hidden="true">↓</span></a>
                </div>
              </div>
              <div className="hero-card">
                <div className="hero-card-top"><span className="card-kicker">ESCROW PROTECTED</span><span className="shield-icon">✓</span></div>
                <div className="hero-amount">ETH <span>↗</span></div>
                <div className="hero-card-rule" />
                <div className="hero-card-bottom"><span>Funded before work begins</span><span className="live-indicator">ON-CHAIN</span></div>
                <div className="hero-orbit orbit-one" /><div className="hero-orbit orbit-two" />
              </div>
              <div className="hero-index">01 <span>/</span> 03</div>
            </section>

            <section className="stats-row" aria-label="Marketplace overview">
              <div className="stat"><strong>{jobs.length}</strong><span>LISTINGS</span></div>
              <div className="stat"><strong>{jobs.filter((job) => job.status === 0).length}</strong><span>OPEN NOW</span></div>
              <div className="stat"><strong>{jobs.filter((job) => job.status === 1).length}</strong><span>IN PROGRESS</span></div>
              <div className="stats-note">A marketplace powered by <span>transparent escrow.</span></div>
            </section>

            <section className="listing-section" id="open-listings">
              <div className="section-heading">
                <div><span className="eyebrow">THE OPPORTUNITY BOARD</span><h2>Find your next <span>great project.</span></h2></div>
                <button className="button button-outline" onClick={connectWallet} disabled={isLoading}>↻ <span className="refresh-label">Refresh</span></button>
              </div>
              {isLoading && <div className="loading-bar" />}
              {!jobs.length ? (
                <div className="empty-state">
                  <span className="empty-icon">✳</span>
                  <h3>No listings just yet</h3>
                  <p>Be the first to publish a project. Listings will appear here once they’re on-chain.</p>
                  <button className="button button-primary" onClick={() => setActiveView("dashboard")}>Create a listing</button>
                </div>
              ) : (
                <div className="job-grid">
                  {jobs.map((job) => {
                    const mine = ownListing(job);
                    const status = JOB_STATUSES[job.status] || "Unknown";
                    return (
                      <article className="job-card" key={`${job.employerId}-${job.id}`}>
                        <div className="job-card-head">
                          <span className={`status-pill status-${status.toLowerCase().replace(" ", "-")}`}><span />{status}</span>
                          <span className="job-number">DW-{String(job.id).padStart(3, "0")}</span>
                        </div>
                        <h3>{job.title}</h3>
                        <p className="job-description">{job.description}</p>
                        <div className="job-meta">
                          <div><span className="meta-label">BUDGET</span><strong>{formatEther(job.price)}</strong></div>
                          <div><span className="meta-label">DEADLINE</span><strong>{formatDate(job.deadline)}</strong></div>
                        </div>
                        <div className="job-card-footer">
                          <div className="employer-by"><span className="avatar">{String(job.employerName || "E").slice(0, 1).toUpperCase()}</span><span><small>POSTED BY</small><strong>{job.employerName} {mine && <em>· YOU</em>}</strong></span></div>
                          {job.status === 0 && !mine && freelancer && (
                            <button className="button button-primary button-small" onClick={() => applyForJob(job)} disabled={!!pendingAction || appliedTo(job)}>
                              {appliedTo(job) ? "Applied" : pendingAction ? "Working..." : "Apply ↗"}
                            </button>
                          )}
                          {job.status === 0 && !mine && !freelancer && (
                            <button className="button button-outline button-small" onClick={() => setActiveView("dashboard")}>Join to apply ↗</button>
                          )}
                        </div>
                        {mine && job.applications.length > 0 && (
                          <div className="applicant-list">
                            <span className="meta-label">APPLICANTS · {job.applications.length}</span>
                            {job.applications.map((profile) => {
                              const id = valueOf(profile, "id", 0);
                              return (
                                <div className="applicant-row" key={String(id)}>
                                  <span>{valueOf(profile, "namee", 1)} <small>{valueOf(profile, "experienceYears", 3)} yrs · {shortAddress(valueOf(profile, "wallet", 2))}</small></span>
                                  {job.status === 0 && (
                                    <button className="text-button" disabled={!!pendingAction} onClick={createJobAction("Hire freelancer", () => contract.hireFreelancer(job.employerId, id, job.id))}>Hire</button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                        {mine && job.status === 0 && (
                          <div className="job-actions">
                            <button className="text-button danger-text" disabled={!!pendingAction} onClick={createJobAction("Close listing and refund escrow", () => contract.closeJob(job.employerId, job.id))}>Close listing &amp; refund</button>
                          </div>
                        )}
                        {mine && job.status === 1 && (
                          <div className="job-actions">
                            <button className="button button-primary button-small" disabled={!!pendingAction} onClick={createJobAction("Release escrow payment", () => contract.releaseEscrowPayment(job.employerId, job.id, job.hiredFreelancerId))}>Release payment</button>
                            <button className="text-button danger-text" disabled={!!pendingAction} onClick={createJobAction("Cancel project and refund", () => contract.cancelledJob(job.employerId, job.id))}>Cancel &amp; refund</button>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        ) : (
          <section className="workspace">
            <div className="workspace-intro">
              <span className="eyebrow">YOUR DEWORK</span>
              <h1>Make good work <span>happen.</span></h1>
              <p>Set up a profile, manage your projects, or find your next opportunity.</p>
              {address && <span className="account-chip"><span className="connection-dot" />{shortAddress(address)} · CHAIN {chainId}</span>}
            </div>
            {!address ? (
              <div className="empty-state connect-state"><span className="empty-icon">◈</span><h3>Connect your wallet</h3><p>Your wallet is your account on Dework. Connect it to create a profile or manage projects.</p><button className="button button-primary" onClick={connectWallet}>Connect wallet ↗</button></div>
            ) : (
              <div className="workspace-grid">
                <div className="workspace-column">
                  <section className="panel">
                    <div className="panel-heading"><div><span className="eyebrow">FOR INDEPENDENTS</span><h2>Freelancer profile</h2></div><span className="panel-icon">✳</span></div>
                    {freelancer ? (
                      <div className="profile-summary">
                        <span className="profile-avatar">{String(valueOf(freelancer, "namee", 1)).slice(0, 1).toUpperCase()}</span>
                        <div><strong>{valueOf(freelancer, "namee", 1)}</strong><p>{valueOf(freelancer, "experienceYears", 3)} years experience · {formatEther(valueOf(freelancer, "hourlyRateWei", 5))}/hr</p><small>Freelancer ID #{String(valueOf(freelancer, "id", 0))}</small></div>
                      </div>
                    ) : (
                      <form className="form-stack" onSubmit={(event) => submitRegistration(event, "freelancer")}>
                        <label>Your name<input name="name" required maxLength="80" placeholder="How should clients know you?" /></label>
                        <div className="form-pair">
                          <label>Years of experience<input name="experience" type="number" min="0" max="255" step="1" required placeholder="3" /></label>
                          <label>Hourly rate (ETH)<input name="rate" type="number" min="0.000000000000000001" step="0.000000000000000001" required placeholder="0.02" /></label>
                        </div>
                        <p className="form-hint">Your rate is stored in Wei. Creating a profile costs gas, but no listing fee.</p>
                        <button className="button button-primary" disabled={!!pendingAction}>{pendingAction || "Create freelancer profile ↗"}</button>
                      </form>
                    )}
                  </section>
                  <section className="panel">
                    <div className="panel-heading"><div><span className="eyebrow">YOUR ACTIVITY</span><h2>Applications</h2></div><span className="count-badge">{myApplications.length}</span></div>
                    {myApplications.length ? (
                      <div className="activity-list">{myApplications.map((job) => <div className="activity-row" key={`${job.employerId}-${job.id}`}><div><strong>{job.title}</strong><span>{job.employerName} · {formatEther(job.price)}</span></div><span className={`status-pill status-${(JOB_STATUSES[job.status] || "unknown").toLowerCase().replace(" ", "-")}`}><span />{JOB_STATUSES[job.status]}</span></div>)}</div>
                    ) : <p className="muted-copy">Your job applications will show up here.</p>}
                  </section>
                </div>

                <div className="workspace-column">
                  <section className="panel">
                    <div className="panel-heading"><div><span className="eyebrow">FOR TEAMS</span><h2>Employer workspace</h2></div><span className="panel-icon">↗</span></div>
                    {employer ? (
                      <>
                        <div className="balance-cards">
                          <div><span>ESCROW BALANCE</span><strong>{formatEther(employerBalance)}</strong></div>
                          <div><span>AVAILABLE TO WITHDRAW</span><strong>{formatEther(withdrawableBalance)}</strong></div>
                        </div>
                        {withdrawableBalance > 0n && (
                          <button className="button button-outline withdraw-button" disabled={!!pendingAction} onClick={createJobAction("Withdraw available funds", () => contract.withdrawAmount(employer.id, withdrawableBalance))}>Withdraw available funds ↗</button>
                        )}
                        <div className="panel-divider" />
                        <h3 className="subheading">Publish a listing</h3>
                        <form className="form-stack" onSubmit={submitJob}>
                          <label>Project title<input name="title" required maxLength="100" placeholder="e.g. Build a product landing page" /></label>
                          <label>What needs to be done?<textarea name="description" rows="3" required maxLength="2000" placeholder="Describe the work, deliverables, and skills you need." /></label>
                          <div className="form-pair">
                            <label>Fixed budget (ETH)<input name="price" type="number" min="0.000000000000000001" step="0.000000000000000001" required placeholder="0.5" /></label>
                            <label>Deadline from today (days)<input name="deadline" type="number" min="1" step="1" required placeholder="14" /></label>
                          </div>
                          <p className="form-hint">The full budget is deposited into escrow when you publish. A 10% platform fee is applied when payment is released.</p>
                          <button className="button button-primary" disabled={!!pendingAction}>{pendingAction || "Publish & fund escrow ↗"}</button>
                        </form>
                      </>
                    ) : (
                      <form className="form-stack" onSubmit={(event) => submitRegistration(event, "employer")}>
                        <p className="muted-copy">Create an employer profile to publish listings, review applicants, and manage escrow payments.</p>
                        <label>Company or client name<input name="name" required maxLength="80" placeholder="Your name or organization" /></label>
                        <button className="button button-primary" disabled={!!pendingAction}>{pendingAction || "Create employer profile ↗"}</button>
                      </form>
                    )}
                  </section>
                  <section className="escrow-note"><span className="shield-icon">✓</span><div><strong>Escrow, by design.</strong><p>Listing budgets are held by the contract. Employers release payment when work is complete; unused escrow can be refunded when a listing is closed.</p></div></section>
                </div>
              </div>
            )}
          </section>
        )}
      </main>

      <footer className="footer"><a className="brand footer-brand" href="#" onClick={() => setActiveView("marketplace")}><span className="brand-mark">d</span><span>dework<span className="brand-dot">.</span></span></a><span>WORK, WITH TRUST BUILT IN.</span><span>{address ? `CONNECTED · ${shortAddress(address)}` : "A DECENTRALIZED WORKPLACE"}</span></footer>
    </div>
  );
}

export default App;
