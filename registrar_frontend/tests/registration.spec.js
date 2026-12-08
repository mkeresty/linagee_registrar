const { test, expect } = require('@playwright/test');
const { ethers } = require('ethers');

const registrar = '0x5564886ca2C518d1964E5FCea4f423b41Db9F561';
const account = '0x1111111111111111111111111111111111111111';
const hash = '0x' + '1'.repeat(64);
const blockHash = '0x' + '2'.repeat(64);
const abi = new ethers.utils.Interface(require('../contract-abi.json'));
const reservation = abi.encodeFunctionData('reserve', [ethers.utils.formatBytes32String('new-name')]);

async function mockEthereum(page, initialWalletState = {}) {
  const rpc = { lookupFails: false, receiptStatus: null };
  const transaction = {
    hash,
    type: '0x0',
    blockNumber: null,
    blockHash: null,
    transactionIndex: null,
    from: account,
    to: registrar,
    gas: '0x186a0',
    gasPrice: '0x1',
    value: '0x0',
    input: reservation,
    nonce: '0x0',
    v: '0x25',
    r: hash,
    s: blockHash,
  };

  await page.route(/^https:\/\/(ethereum-rpc\.publicnode\.com|eth\.drpc\.org)\//, async route => {
    const { id, method, params } = route.request().postDataJSON();
    const response = { jsonrpc: '2.0', id };
    if (method === 'eth_call' && params[0].to.toLowerCase() === registrar.toLowerCase()) {
      const [name] = abi.decodeFunctionData('owner', params[0].data);
      const isTaken = ethers.utils.parseBytes32String(name) === 'taken';
      if (rpc.lookupFails) {
        response.error = { code: -32000, message: 'RPC unavailable' };
      } else {
        response.result = abi.encodeFunctionResult('owner', [isTaken ? account : ethers.constants.AddressZero]);
      }
    } else if (method === 'eth_getTransactionReceipt') {
      response.result = rpc.receiptStatus ? {
        transactionHash: hash,
        transactionIndex: '0x0',
        blockHash,
        blockNumber: '0x100',
        from: account,
        to: registrar,
        cumulativeGasUsed: '0x186a0',
        gasUsed: '0x186a0',
        effectiveGasPrice: '0x1',
        contractAddress: null,
        logs: [],
        status: rpc.receiptStatus,
        type: '0x0',
      } : null;
    } else {
      const results = {
        eth_blockNumber: rpc.receiptStatus ? '0x100' : '0xff',
        eth_chainId: '0x1',
        eth_getBalance: '0x1000000000000000000',
        eth_getCode: '0x',
        eth_call: '0x' + '0'.repeat(64),
      };
      if (!(method in results)) throw new Error(`Unexpected public RPC method: ${method}`);
      response.result = results[method];
    }
    await route.fulfill({ json: response });
  });

  await page.addInitScript(({ account, transaction, initialWalletState }) => {
    const wallet = { chainId: '0x1', connected: false, failEstimate: false, rejectSend: false, sent: [], ...initialWalletState };
    const listeners = {};
    wallet.switchChain = chainId => {
      wallet.chainId = chainId;
      listeners.chainChanged?.forEach(listener => listener(chainId));
    };
    window.testWallet = wallet;
    window.ethereum = {
      isMetaMask: true,
      on(event, listener) {
        (listeners[event] ||= new Set()).add(listener);
      },
      removeListener(event, listener) {
        listeners[event]?.delete(listener);
      },
      async request({ method, params }) {
        switch (method) {
          case 'eth_chainId':
            return wallet.chainId;
          case 'net_version':
            return String(Number(wallet.chainId));
          case 'eth_requestAccounts':
            wallet.connected = true;
            return [account];
          case 'eth_accounts':
            return wallet.connected ? [account] : [];
          case 'eth_estimateGas':
            if (wallet.failEstimate) throw new Error('Cannot estimate gas');
            return transaction.gas;
          case 'eth_sendTransaction':
            if (wallet.rejectSend) throw Object.assign(new Error('User rejected the request'), { code: 4001 });
            wallet.sent.push(params[0]);
            return transaction.hash;
          case 'eth_getTransactionByHash':
            return transaction;
          case 'eth_blockNumber':
            return '0x100';
          default:
            throw new Error(`Unexpected wallet method: ${method}`);
        }
      },
    };
  }, { account, transaction, initialWalletState });

  return rpc;
}

async function search(page, name) {
  await page.getByRole('textbox', { name: 'Name' }).fill(name);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
}

async function connectWallet(page) {
  await page.getByRole('button', { name: 'Connect Wallet', exact: true }).click();
  await page.getByRole('button', { name: 'MetaMask' }).click();
}

test('looks up names without a wallet, handles lookup errors and clears stale availability', async ({ page }) => {
  const rpc = await mockEthereum(page);
  rpc.lookupFails = true;
  await page.goto('/');
  await search(page, 'new-name');
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t check availability.' })).toBeVisible();
  await expect(page.getByText('Available', { exact: true })).toHaveCount(0);

  rpc.lookupFails = false;
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByText('Available', { exact: true })).toBeVisible();
  await expect(page.getByText('Connect your wallet to register.')).toBeVisible();

  const input = page.getByRole('textbox', { name: 'Name' });
  await input.fill('é'.repeat(16));
  await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeDisabled();
  await expect(page.getByText('Available', { exact: true })).toHaveCount(0);
  await search(page, 'taken');
  await expect(page.getByText('Unavailable,')).toBeVisible();
  await expect(page.getByRole('link', { name: 'owner' })).toHaveAttribute('href', `https://etherscan.io/address/${account}`);
});

test('blocks registration on the wrong network', async ({ page }) => {
  await mockEthereum(page);
  await page.goto('/');
  await search(page, 'new-name');
  await connectWallet(page);
  await expect(page.getByRole('button', { name: 'Register', exact: true })).toBeEnabled();
  await page.evaluate(() => window.testWallet.switchChain('0x5'));
  await expect(page.getByText('Switch your wallet to Ethereum Mainnet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Register', exact: true })).toBeDisabled();
});

test('shows preparation and wallet errors, then confirms a successful retry', async ({ page }) => {
  const rpc = await mockEthereum(page, { failEstimate: true, rejectSend: true });
  await page.goto('/');
  await search(page, 'new-name');
  await connectWallet(page);

  const register = page.getByRole('button', { name: 'Register', exact: true });
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t prepare registration' })).toBeVisible();
  await expect(register).toBeDisabled();
  await page.evaluate(() => { window.testWallet.failEstimate = false; });
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(register).toBeEnabled();

  await register.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Your wallet declined registration' })).toBeVisible();
  await page.evaluate(() => { window.testWallet.rejectSend = false; });
  await register.click();
  await expect(page.getByText('Waiting for confirmation on Ethereum.')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Name' })).toBeDisabled();
  const sent = await page.evaluate(() => window.testWallet.sent);
  expect(sent).toHaveLength(1);
  expect(sent[0].data).toBe(reservation);
  expect(sent[0].to.toLowerCase()).toBe(registrar.toLowerCase());

  rpc.receiptStatus = '0x1';
  await expect(page.getByRole('status')).toHaveText('new-name registered!', { timeout: 12_000 });
  await expect(page.getByRole('link', { name: 'Etherscan', exact: true })).toHaveAttribute('href', `https://etherscan.io/tx/${hash}`);
});

test('reports a reverted receipt without claiming registration', async ({ page }) => {
  const rpc = await mockEthereum(page);
  rpc.receiptStatus = '0x0';
  await page.goto('/');
  await search(page, 'new-name');
  await connectWallet(page);
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Registration reverted on Ethereum' })).toBeVisible();
  await expect(page.getByText('new-name registered!')).toHaveCount(0);
});
