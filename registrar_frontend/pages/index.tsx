import React from 'react';
import type { NextPage } from 'next';
import {
  chain,
  useAccount,
  useContractRead,
  useContractWrite,
  useNetwork,
  usePrepareContractWrite,
  useWaitForTransaction,
} from 'wagmi';
import { ethers } from 'ethers';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import contractInterface from '../contract-abi.json';
import FlipCard, { BackCard, FrontCard } from '../components/FlipCard';

const registrarAddress = '0x5564886ca2C518d1964E5FCea4f423b41Db9F561';
const contractConfig = {
  addressOrName: registrarAddress,
  contractInterface,
  chainId: chain.mainnet.id,
};

function encodeName(name: string) {
  try {
    return name.length && !name.includes('\0')
      ? ethers.utils.formatBytes32String(name)
      : undefined;
  } catch {
    return undefined;
  }
}

const Home: NextPage = () => {
  const [inputField, setField] = React.useState('');
  const [owner, setOwner] = React.useState<string>();
  const [lookupError, setLookupError] = React.useState(false);
  const inputBytes = encodeName(inputField);
  const available = owner === ethers.constants.AddressZero;
  const { isConnected } = useAccount();
  const { chain: walletChain } = useNetwork();
  const onMainnet = walletChain?.id === chain.mainnet.id;

  const { refetch: checkOwner, isFetching: checkingOwner } = useContractRead({
    ...contractConfig,
    functionName: 'owner',
    args: [inputBytes],
    enabled: false,
  });
  const preparation = usePrepareContractWrite({
    ...contractConfig,
    functionName: 'reserve',
    args: [inputBytes],
    enabled: available && isConnected && onMainnet,
  });
  const { data: submitted, write: reserve, isLoading: awaitingWallet, error: reserveError, reset } =
    useContractWrite(preparation.config);
  const { data: receipt, error: confirmationError } = useWaitForTransaction({
    chainId: chain.mainnet.id,
    hash: submitted?.hash,
    timeout: 120_000,
  });

  const isMinted = receipt?.status === 1;
  const reverted = receipt?.status === 0;
  const awaitingConfirmation = Boolean(submitted && !receipt && !confirmationError);
  const busy = checkingOwner || awaitingWallet || awaitingConfirmation;
  const showRegister = available && isConnected && !submitted;
  const preparing = preparation.isFetching;

  async function search() {
    reset();
    setOwner(undefined);
    setLookupError(false);
    const result = await checkOwner();
    if (result.isSuccess && typeof result.data === 'string') {
      setOwner(result.data);
    } else {
      setLookupError(true);
    }
  }

  function changeName(event: React.ChangeEvent<HTMLInputElement>) {
    setField(event.target.value);
    setOwner(undefined);
    setLookupError(false);
    reset();
  }

  return (
    <div className="page">
      <div className="container">
        <div className="mobile" style={{ flex: '1 1 auto', display: 'column' }}>
          <div className="mobile2" style={{ padding: '24px 24px 24px 0' }}>
            <h1 className="pad-bottom15x">Ethereum's First Registrar</h1>
            <h2 className="pad-bottom15x">Register a name</h2>
            <TextField
              sx={{ input: { color: 'white' } }}
              className="white"
              id="registration-name"
              label="Name"
              variant="outlined"
              value={inputField}
              onChange={changeName}
              disabled={busy}
              error={Boolean(inputField && !inputBytes)}
              helperText={inputField && !inputBytes ? 'Enter a valid name of up to 31 UTF-8 bytes.' : undefined}
            />
            <div aria-live="polite">
              {checkingOwner && <p>Checking availability…</p>}
              {lookupError && <p role="alert">Couldn’t check availability. Try searching again.</p>}
              {owner && !available && (
                <p style={{ marginTop: 24, color: 'red' }}>
                  Unavailable, <a href={`https://etherscan.io/address/${owner}`} target="_blank" rel="noopener noreferrer">owner</a>
                </p>
              )}
              {available && !submitted && <p style={{ marginTop: 24, color: '#9afa92' }}>Available</p>}
              {available && !isConnected && !submitted && <p>Connect your wallet to register.</p>}
              {showRegister && !onMainnet && <p>Switch your wallet to Ethereum Mainnet.</p>}
              {showRegister && onMainnet && preparation.error && (
                <p role="alert">Couldn’t prepare registration. Check your wallet balance and search again.</p>
              )}
              {reserveError && (
                <p role="alert">Your wallet declined registration or couldn’t send the transaction. You can try again.</p>
              )}
              {awaitingWallet && <p>Confirm the registration in your wallet.</p>}
              {awaitingConfirmation && <p>Waiting for confirmation on Ethereum.</p>}
              {reverted && <p role="alert">Registration reverted on Ethereum. Search again before retrying.</p>}
              {confirmationError && <p role="alert">Couldn’t confirm registration. Check the transaction on Etherscan.</p>}
              {submitted && !isMinted && (
                <p>
                  <a href={`https://etherscan.io/tx/${submitted.hash}`} target="_blank" rel="noopener noreferrer">
                    View transaction on Etherscan
                  </a>
                </p>
              )}
            </div>
            <Button
              size="large"
              variant="contained"
              color="secondary"
              style={{ marginTop: 24 }}
              className="white search"
              disabled={!inputBytes || busy}
              onClick={search}
            >
              Search
            </Button>
            {showRegister && (
              <Button
                size="large"
                variant="contained"
                color="success"
                style={{ marginTop: 24 }}
                className="white button mobile-button"
                disabled={!onMainnet || !reserve || preparing || Boolean(preparation.error) || busy}
                onClick={() => reserve?.()}
              >
                {preparing ? 'Preparing…' : 'Register'}
              </Button>
            )}
          </div>
        </div>
        <div style={{ flex: '0 0 auto' }}>
          <FlipCard>
            <FrontCard isCardFlipped={isMinted}>
              <div className="main-img gradient center-content" style={{ padding: 24 }}>
                <h1>{inputField || 'Name'}</h1>
              </div>
            </FrontCard>
            <BackCard isCardFlipped={isMinted}>
              <div className="main-img gradient center-content" style={{ padding: 24 }}>
                {isMinted && (
                  <Stack spacing={2}>
                    <h1 role="status">{inputField} registered!</h1>
                    <p>You are now part of history</p>
                    <p>
                      View on{' '}
                      <a href={`https://etherscan.io/tx/${receipt.transactionHash}`} target="_blank" rel="noopener noreferrer">
                        Etherscan
                      </a>
                    </p>
                    <p>
                      <a href={`https://etherscan.io/address/${registrarAddress}`} target="_blank" rel="noopener noreferrer">
                        Explore the contract
                      </a>
                    </p>
                  </Stack>
                )}
              </div>
            </BackCard>
          </FlipCard>
        </div>
      </div>
    </div>
  );
};

export default Home;
