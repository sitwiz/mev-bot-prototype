require('dotenv').config();
const { ethers } = require("ethers");
const { FlashbotsBundleProvider, FlashbotsBundleResolution } = require("@flashbots/ethers-provider-bundle");

BigInt.prototype.toJSON = function() { return this.toString() };

const RPC_URL = process.env.RPC_URL;
const PRIVATE_KEY = process.env.PRIVATE_KEY;
const EXECUTOR_ADDRESS = "0x64F6220E6f11bE23eDe51d9A331C89B732379936"; 
const FLASHBOTS_RELAY = "https://relay-sepolia.flashbots.net";

function solveOptimalInput(rIn, rOut) {
    const optimal = (rIn * 50n) / 10000n; 
    const maxRisk = ethers.parseUnits("0.5", "ether");
    return optimal > maxRisk ? maxRisk : (optimal < ethers.parseUnits("0.005", "ether") ? ethers.parseUnits("0.01", "ether") : optimal);
}

async function main() {
    const provider = new ethers.WebSocketProvider(RPC_URL);
    const wallet = new ethers.Wallet(PRIVATE_KEY, provider);
    const flashbotsProvider = await FlashbotsBundleProvider.create(provider, ethers.Wallet.createRandom(), FLASHBOTS_RELAY, "sepolia");

    const ROUTER_ADDR = "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D".toLowerCase();
    const FACTORY_ADDR = "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f";

    const EX_ABI = ["function performSandwich(address pair, address tokenOut, uint256 amountIn) external"];
    const PAIR_ABI = ["function getReserves() external view returns (uint112, uint112, uint32)"];
    const FACTORY_ABI = ["function getPair(address, address) external view returns (address)"];

    const exInterface = new ethers.Interface(EX_ABI);
    const routerInterface = new ethers.Interface(["function swapExactETHForTokens(uint amountOutMin, address[] path, address to, uint deadline)"]);
    const factory = new ethers.Contract(FACTORY_ADDR, FACTORY_ABI, provider);

    console.log(`🦅 APEX ENGINE ONLINE | Operator: ${wallet.address}`);
    
    setInterval(async () => {
        const block = await provider.getBlockNumber();
        console.log(`📡 Scanning... [Block: ${block}]`);
    }, 25000);

    provider.on("pending", async (hash) => {
        try {
            const tx = await provider.getTransaction(hash);
            if (!tx || !tx.to || tx.to.toLowerCase() !== ROUTER_ADDR) return;

            console.log(`🎯 TARGET DETECTED: ${hash.substring(0, 15)}`);

            const decoded = routerInterface.parseTransaction({ data: tx.data });
            const path = decoded.args.path;
            const [tIn, tOut] = [path[0], path[path.length - 1]];

            const pairAddress = await factory.getPair(tIn, tOut);
            if (pairAddress === ethers.ZeroAddress) {
                console.log("⏭️ Skipping: No Pool Found");
                return;
            }

            const pair = new ethers.Contract(pairAddress, PAIR_ABI, provider);
            const [res0, res1] = await pair.getReserves();
            const [rIn, rOut] = tIn.toLowerCase() < tOut.toLowerCase() ? [res0, res1] : [res1, res0];

            const optimalAmount = solveOptimalInput(rIn, rOut);
            const blockNumber = await provider.getBlockNumber();
            const pinnedNonce = await provider.getTransactionCount(wallet.address, 'latest');

            const priorityFee = (tx.maxPriorityFeePerGas || 0n) + ethers.parseUnits("1", "gwei");
            const maxFee = (tx.maxFeePerGas || 0n) + ethers.parseUnits("2", "gwei");

            const bundle = [
                { signer: wallet, transaction: { to: EXECUTOR_ADDRESS, data: exInterface.encodeFunctionData("performSandwich", [pairAddress, tOut, optimalAmount]), maxPriorityFeePerGas: priorityFee, maxFeePerGas: maxFee, type: 2, chainId: 11155111, gasLimit: 250000, nonce: pinnedNonce, value: optimalAmount }},
                { signedTransaction: tx.serialized },
                { signer: wallet, transaction: { to: EXECUTOR_ADDRESS, data: exInterface.encodeFunctionData("performSandwich", [pairAddress, tIn, 0]), maxPriorityFeePerGas: priorityFee, maxFeePerGas: maxFee, type: 2, chainId: 11155111, gasLimit: 250000, nonce: pinnedNonce + 1 }}
            ];

            const signedBundle = await flashbotsProvider.signBundle(bundle);
            const sim = await flashbotsProvider.simulate(signedBundle, blockNumber + 1);

            // 🛠️ RESTORED ERROR LOGGER
            if ("error" in sim) {
                console.log(`❌ SIMULATION REJECTED: ${sim.error.message}`);
            } else {
                console.table(sim.results.map((r, i) => ({
                    tx: i === 1 ? "Victim" : "Bot",
                    revert: r.revert || "none",
                    gas: r.gasUsed
                })));

                console.log(`🔥 BLASTING...`);
                [0, 1, 2, 3, 4].forEach(i => flashbotsProvider.sendBundle(bundle, blockNumber + 1 + i));
            }
        } catch (e) { }
    });
}
main().catch(console.error);
