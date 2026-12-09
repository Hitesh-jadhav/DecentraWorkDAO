# Dework frontend

The React/Vite app connects to the `Dework` contract using the ABI in `src/deworkAbi/dework.json`.

## Run locally

1. Start a local EVM node, for example `anvil`.
2. Deploy `Dework` to the node and note the deployed contract address.
3. Configure the browser wallet for the same network. Anvil uses chain ID `31337`.
4. Start the frontend:

   ```sh
   npm install
   npm run dev
   ```

5. In the app, enter the deployed contract address and connect the wallet. The app checks that contract bytecode exists at the address on the currently selected wallet network.

The default address is the common first Anvil deployment address. Change it in the app if your deployment differs. To provide a different initial value, set `VITE_DEWORK_ADDRESS` before starting Vite. This variable is public frontend configuration; never put private keys or secrets in a `VITE_` variable.

## Contract workflows

- Register one freelancer or employer profile per wallet.
- Employers publish listings by depositing the exact fixed budget into escrow.
- Freelancers apply once per open listing.
- Employers hire an applicant, then release escrow after the work is complete, or cancel/close a listing to refund escrow.
- Employers can withdraw funds made available by late-payment deductions.

The contract currently charges a 10% platform fee from the payment amount when escrow is released. On-chain state is refreshed after each confirmed transaction and can also be refreshed manually from the marketplace.
