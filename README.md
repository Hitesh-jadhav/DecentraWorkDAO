# Dework

Dework is an on-chain freelance marketplace. Employers publish fixed-price projects funded in escrow; freelancers apply, employers select a freelancer, and payment is released through the smart contract.

The repository contains:

- **Solidity contract:** `src/Dework.sol`
- **Foundry tests and deployment script:** `test/` and `script/Dework.s.sol`
- **React/Vite frontend:** `app/`

## Requirements

- [Foundry](https://getfoundry.sh/) (`forge` and `anvil`)
- Node.js 20.19+ or 22.12+, with npm
- MetaMask or another EIP-1193-compatible wallet for frontend transactions

Check the tools are available:

```powershell
forge --version
anvil --version
node --version
npm --version
```

## Quick start: local development

Run the following steps from the repository root. Keep Anvil running in its own terminal.

### 1. Build and test the contract

```powershell
forge build
forge test
```

### 2. Start a local blockchain

In a second terminal:

```powershell
anvil
```

Anvil starts at `http://127.0.0.1:8545` with chain ID `31337`. It prints funded development accounts and their private keys in the terminal.

In MetaMask, add or select a network with:

| Setting | Value |
| --- | --- |
| Network name | Anvil Local |
| RPC URL | `http://127.0.0.1:8545` |
| Chain ID | `31337` |
| Currency symbol | `ETH` |

Import one of the accounts printed by Anvil into MetaMask. **Use these development keys only on your local Anvil chain. Never use a real wallet’s private key for local testing or commit keys to the repository.**

You can import an Anvil development key into Foundry's local keystore for use with `cast`:

```powershell
cast wallet import dework --interactive
```

When prompted, enter the private key for an Anvil development account. Foundry stores it in its local keystore; do not use a production wallet key here.

To send 10 ETH to the example address on Anvil:

```powershell
cast send <Acc_Addr_to_which_send_ethers> --value 10ether --account dework --rpc-url http://127.0.0.1:8545
```

`--account dework` must match an account alias already in Foundry's keystore. The import command above creates the alias `dework1`; if that is the account you intend to send from, change `--account dework` to `--account dework1` (or import the key using the alias `dework`).

### 3. Deploy Dework to Anvil

In another terminal at the repository root, set the private key for a funded Anvil development account and broadcast the deployment:

```powershell
$env:ANVIL_PRIVATE_KEY = "<private key printed by Anvil>"
forge script .\script\Dework.s.sol:DeworkScript --rpc-url http://127.0.0.1:8545 --broadcast --private-key $env:ANVIL_PRIVATE_KEY
Remove-Item Env:\ANVIL_PRIVATE_KEY
```

Copy the `contract deployed address` printed by the script.

> **Before using this beyond local testing:** the current deployment script sets the contract owner to `makeAddr("owner")`, which is not the deployer’s wallet. The contract sends its 10% payment fee to that owner address. Update `script/Dework.s.sol` to use an owner address you control before relying on fee payments or deploying to a persistent/public network.

### 4. Start the frontend

In a separate terminal:

```powershell
Set-Location .\app
npm install
npm run dev
```

Open the local URL printed by Vite (normally `http://localhost:5173`). In Dework:

1. Make sure MetaMask is on **Anvil Local (31337)** and connected to an Anvil-funded account.
2. Enter the deployed contract address in the **Contract** field. The app remembers the address in this browser.
3. Select the wallet if prompted, then click **Connect wallet**.
4. Register an employer or freelancer profile and use the Marketplace/Workspace screens.

The app checks that contract bytecode exists at the entered address on the wallet’s selected network. If the check fails, verify both the network and address.

You can optionally set an initial contract address in `app/.env.local`:

```dotenv
VITE_DEWORK_ADDRESS=0xYourDeployedContractAddress
```

Vite environment variables are public and included in frontend code. **Never put private keys, seed phrases, or other secrets in a `VITE_` variable.**

## Frontend commands

Run these from `app/`:

```powershell
npm run dev
npm run lint
npm run build
npm run preview
```

`npm run preview` serves the production build created by `npm run build`.

## Main contract workflows

- Each wallet can register a freelancer profile and an employer profile once.
- Freelancer hourly rates and employer budgets are entered in ETH by the frontend and sent to the contract in Wei.
- Employers publish a listing by depositing the exact fixed budget into escrow.
- Freelancers can apply once to each open listing.
- The employer who created a listing can hire an applicant, release payment, or close/cancel the listing to refund escrow.
- Late completion reduces the payout by 5% per day, capped at 100%. The employer can withdraw the deducted amount.
- When payment is released, the contract sends 10% of the post-penalty payout to `owner`; the freelancer receives the remainder.

All transactions require wallet approval and gas. Listing creation also requires the full escrow budget in addition to gas.

## Reset the local chain

Resetting Anvil removes local transactions, balances, and contract deployments. After a reset, deploy Dework again and update the contract address in the app.

To restart Anvil, press **Ctrl+C** in its terminal and run `anvil` again. To reset the running node without stopping it:

```powershell
$body = '{"jsonrpc":"2.0","method":"anvil_reset","params":[],"id":1}'
Invoke-RestMethod -Uri 'http://127.0.0.1:8545' -Method Post -ContentType 'application/json' -Body $body
```

## Troubleshooting

- **“No contract was found at this address”** — MetaMask is likely on a different network, or the address is from an earlier Anvil deployment. Select chain `31337` and use the address printed by the latest deploy.
- **MetaMask transaction remains pending** — confirm Anvil is running at the configured RPC URL. Anvil normally mines transactions automatically. Check MetaMask’s Activity for an older transaction from the same account blocking its nonce; cancel it if offered, or try another funded Anvil development account.
- **Registration reverts as already registered** — profiles are unique per wallet and role. Use the existing profile or another Anvil account.
- **Listing creation reverts** — the transaction value must equal the listing’s fixed budget; ensure the employer account also has ETH for gas.
- **Wallet extension warnings in the browser console** — messages from `contentscript.js`, `inpage.js`, or other `chrome-extension://` URLs are emitted by browser extensions, not this application. For local testing, disable competing wallet extensions and reload.
