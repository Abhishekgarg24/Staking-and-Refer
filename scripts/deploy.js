// scripts/deploy.js
const hre = require("hardhat");

async function main() {
  const [deployer] = await hre.ethers.getSigners();

  console.log("🚀 Deploying contracts with account:", deployer.address);
  console.log("💰 Balance:", hre.ethers.formatEther(await hre.ethers.provider.getBalance(deployer.address)), "BNB");

  // Deploy BEP20 token
  const Token = await hre.ethers.getContractFactory("BEP20");
  const token = await Token.deploy();
  await token.waitForDeployment();
  const tokenAddress = await token.getAddress();
  console.log("✅ BEP20 deployed at:", tokenAddress);

  // Deploy SimpleStaking
  const Staking = await hre.ethers.getContractFactory("SimpleStaking");
  const staking = await Staking.deploy(tokenAddress);
  await staking.waitForDeployment();
  const stakingAddress = await staking.getAddress();
  console.log("✅ SimpleStaking deployed at:", stakingAddress);

  // Mint tokens to owner
  const mintAmount = hre.ethers.parseEther("1000000"); // 1M tokens
  const mintTx = await token.publicMint(deployer.address, mintAmount);
  await mintTx.wait();
  console.log("💸 Minted 1,000,000 BEP tokens to deployer");

  // Approve staking contract to take 100k tokens for reward pool
  const approveTx = await token.approve(stakingAddress, hre.ethers.parseEther("100000"));
  await approveTx.wait();

  // Add initial staking funds
  const addFundTx = await staking.ownerAddFund(hre.ethers.parseEther("100000"));
  await addFundTx.wait();
  console.log("🏦 Added 100,000 BEP tokens to staking pool");

  console.log("\n✅ Deployment completed!");
  console.log("Token:", tokenAddress);
  console.log("Staking:", stakingAddress);
}

main().catch((error) => {
  console.error("❌ Deployment failed:", error);
  process.exit(1);
});
