const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("SimpleStaking", function () {
  let Token, Staking;
  let token, staking;
  let owner, user1, user2, referrer, other;

  const ONE_ETHER = ethers.parseEther("1");
  const HUNDRED = ethers.parseEther("100");

  beforeEach(async function () {
    [owner, user1, user2, referrer, other] = await ethers.getSigners();

    // Deploy token
    Token = await ethers.getContractFactory("BEP20");
    token = await Token.deploy();
    await token.waitForDeployment();

    // Deploy staking
    const tokenAddress = await token.getAddress();
    const StakingFactory = await ethers.getContractFactory("SimpleStaking");
    staking = await StakingFactory.deploy(tokenAddress);
    await staking.waitForDeployment();

    // Mint tokens
    await token.publicMint(owner.address, ethers.parseEther("1000000"));
    await token.publicMint(user1.address, ethers.parseEther("1000"));
    await token.publicMint(user2.address, ethers.parseEther("1000"));
    await token.publicMint(referrer.address, ethers.parseEther("1000"));

    // Owner funds staking pool
    await token.connect(owner).approve(await staking.getAddress(), ethers.parseEther("100000"));
    await staking.connect(owner).ownerAddFund(ethers.parseEther("100000"));
  });

  describe("Deployment", function () {
    it("should set correct token and owner", async function () {
      expect(await staking.owner()).to.equal(owner.address);
      expect(await staking.stakingToken()).to.equal(await token.getAddress());
    });
  });

  describe("Deposit", function () {
    it("should allow deposit without referrer", async function () {
      await token.connect(user1).approve(await staking.getAddress(), HUNDRED);
      await expect(staking.connect(user1).deposit(HUNDRED, ethers.ZeroAddress))
        .to.emit(staking, "Deposited")
        .withArgs(user1.address, HUNDRED, ethers.ZeroAddress);

      const stake = await staking.stakes(user1.address);
      expect(stake.principal).to.equal(HUNDRED);
      expect(stake.lastClaimTimestamp).to.be.greaterThan(0);
    });

    it("should pay 0.5% referral reward immediately", async function () {
      await token.connect(user2).approve(await staking.getAddress(), HUNDRED);

      const refBalBefore = await token.balanceOf(referrer.address);

      await expect(staking.connect(user2).deposit(HUNDRED, referrer.address))
        .to.emit(staking, "ReferralPaid");

      const refBalAfter = await token.balanceOf(referrer.address);
      const diff = refBalAfter - refBalBefore;

      // 0.5% of 100 tokens = 0.5 token
      expect(diff).to.equal(ethers.parseEther("0.5"));
    });

    it("should not allow deposit of 0", async function () {
      await expect(staking.connect(user1).deposit(0, ethers.ZeroAddress)).to.be.revertedWith("amount 0");
    });
  });

  describe("Claim ROI", function () {
    beforeEach(async function () {
      await token.connect(user1).approve(await staking.getAddress(), HUNDRED);
      await staking.connect(user1).deposit(HUNDRED, ethers.ZeroAddress);
    });

    it("should not allow claim before 24 hours", async function () {
      await expect(staking.connect(user1).claimROI()).to.be.revertedWith("claim too soon");
    });

    it("should allow claim after 24 hours", async function () {
      // fast-forward 1 day
      await ethers.provider.send("evm_increaseTime", [24 * 60 * 60]);
      await ethers.provider.send("evm_mine");

      const reward = HUNDRED / BigInt(100); // 1% of 100 = 1 token

      const balanceBefore = await token.balanceOf(user1.address);
      await expect(staking.connect(user1).claimROI())
        .to.emit(staking, "RewardClaimed")
        .withArgs(user1.address, reward);

      const balanceAfter = await token.balanceOf(user1.address);
      expect(balanceAfter - balanceBefore).to.equal(reward);
    });

    it("should fail if no stake", async function () {
      await expect(staking.connect(user2).claimROI()).to.be.revertedWith("no stake");
    });
  });

  describe("Withdraw", function () {
    beforeEach(async function () {
      await token.connect(user1).approve(await staking.getAddress(), HUNDRED);
      await staking.connect(user1).deposit(HUNDRED, ethers.ZeroAddress);
    });

    it("should withdraw full principal", async function () {
      const before = await token.balanceOf(user1.address);

      await expect(staking.connect(user1).withdrawAll())
        .to.emit(staking, "Withdrawn")
        .withArgs(user1.address, HUNDRED);

      const after = await token.balanceOf(user1.address);
      expect(after - before).to.equal(HUNDRED);

      const stake = await staking.stakes(user1.address);
      expect(stake.principal).to.equal(0);
    });

    it("should fail if no stake", async function () {
      await expect(staking.connect(user2).withdrawAll()).to.be.revertedWith("no stake");
    });
  });

  describe("Owner functions", function () {
    it("should allow owner to add fund", async function () {
      await token.connect(owner).approve(await staking.getAddress(), ONE_ETHER);
      await expect(staking.connect(owner).ownerAddFund(ONE_ETHER))
        .to.emit(staking, "OwnerAddFund")
        .withArgs(owner.address, ONE_ETHER);
    });

    it("should allow owner to recover tokens", async function () {
      const before = await token.balanceOf(owner.address);
      await expect(staking.connect(owner).ownerRecoverTokens(ONE_ETHER))
        .to.emit(staking, "OwnerRecoveredTokens");
      const after = await token.balanceOf(owner.address);
      expect(after).to.be.greaterThan(before);
    });

    it("should revert addFund if amount 0", async function () {
      await expect(staking.connect(owner).ownerAddFund(0)).to.be.revertedWith("amount 0");
    });

    it("should revert recover if amount 0", async function () {
      await expect(staking.connect(owner).ownerRecoverTokens(0)).to.be.revertedWith("amount 0");
    });

    it("should not allow non-owner", async function () {
      await expect(staking.connect(user1).ownerRecoverTokens(ONE_ETHER)).to.be.revertedWith("only owner");
    });
  });

  describe("View helpers", function () {
    it("should return correct time until next claim", async function () {
      await token.connect(user1).approve(await staking.getAddress(), HUNDRED);
      await staking.connect(user1).deposit(HUNDRED, ethers.ZeroAddress);

      const remaining = await staking.timeUntilNextClaim(user1.address);
      expect(remaining).to.be.closeTo(BigInt(24 * 60 * 60), BigInt(5));
    });

    it("should return max uint if no stake", async function () {
      const val = await staking.timeUntilNextClaim(user2.address);
      expect(val).to.equal(ethers.MaxUint256);
    });
  });
});
