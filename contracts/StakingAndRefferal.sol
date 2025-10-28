// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/**
 * @title SimpleStaking
 * @notice A minimal staking contract for BEP-20 tokens on BSC Testnet.
 *
 * Features:
 *  - Users stake a chosen BEP-20 token.
 *  - Earn fixed ROI of 1% every 24 hours on staked principal.
 *  - Referral reward: 0.5% of the referee’s deposit, paid instantly to referrer.
 *  - Only one ROI claim allowed every 24 hours per user.
 *  - Owner can add or recover funds.
 *
 * @dev Assumes the staking contract has sufficient token balance to pay rewards.
 *      Users must `approve` this contract before depositing.
 */
interface IERC20Minimal {
    function transfer(address to, uint256 amt) external returns (bool);
    function transferFrom(address from, address to, uint256 amt) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

contract SimpleStaking {
    // -----------------------------------------------------------------------
    // State variables
    // -----------------------------------------------------------------------

    IERC20Minimal public stakingToken; // Token users stake and receive rewards in
    address public owner;               // Contract owner (admin)

    // Fixed ROI parameters
    uint256 public constant ROI_PERCENT_PER_24H = 1;  // 1% daily
    uint256 public constant ROI_DENOMINATOR = 100;    // Percent base (1/100)
    uint256 public constant REF_PERCENT = 5;          // 0.5% referral (5/1000)
    uint256 public constant REF_DENOM = 1000;
    uint256 public constant CLAIM_INTERVAL = 24 hours; // One claim allowed every 24h

    struct Stake {
        uint256 principal;           // User’s total staked amount
        uint256 lastClaimTimestamp;  // Last time ROI was claimed
    }

    // Mapping: user address => stake details
    mapping(address => Stake) public stakes;

    // -----------------------------------------------------------------------
    // Events
    // -----------------------------------------------------------------------

    event Deposited(address indexed user, uint256 amount, address indexed referrer);
    event Withdrawn(address indexed user, uint256 amount);
    event RewardClaimed(address indexed user, uint256 reward);
    event ReferralPaid(address indexed referrer, address indexed referee, uint256 reward);
    event OwnerRecoveredTokens(address indexed owner, uint256 amount);
    event OwnerAddFund(address indexed owner, uint256 amount);

    // -----------------------------------------------------------------------
    // Modifiers
    // -----------------------------------------------------------------------

    modifier onlyOwner() {
        require(msg.sender == owner, "only owner");
        _;
    }

    // -----------------------------------------------------------------------
    // Constructor
    // -----------------------------------------------------------------------

    /**
     * @param _stakingToken Address of the BEP-20 token to be staked.
     */
    constructor(address _stakingToken) {
        require(_stakingToken != address(0), "zero token");
        stakingToken = IERC20Minimal(_stakingToken);
        owner = msg.sender;
    }

    // -----------------------------------------------------------------------
    // User functions
    // -----------------------------------------------------------------------

    /**
     * @notice Deposit tokens to start earning ROI.
     * @param amount Amount of tokens to stake.
     * @param referrer Address of the referrer (use address(0) if none).
     *
     * Requirements:
     * - Caller must approve `amount` tokens to this contract before calling.
     * - `amount` must be greater than zero.
     * - If `referrer` is valid, 0.5% of `amount` is sent instantly to the referrer.
     */
    function deposit(uint256 amount, address referrer) external {
        require(amount > 0, "amount 0");

        // Transfer staked tokens from user to contract
        bool ok = stakingToken.transferFrom(msg.sender, address(this), amount);
        require(ok, "transferFrom failed");

        // Handle referral payout (0.5%)
        if (referrer != address(0) && referrer != msg.sender) {
            uint256 refReward = (amount * REF_PERCENT) / REF_DENOM;
            if (refReward > 0 && stakingToken.balanceOf(address(this)) >= refReward) {
                bool sent = stakingToken.transfer(referrer, refReward);
                require(sent, "ref transfer failed");
                emit ReferralPaid(referrer, msg.sender, refReward);
            }
        }

        // Update user's stake record
        Stake storage s = stakes[msg.sender];
        s.principal += amount;
        // Reset claim timestamp so users cannot claim immediately after deposit
        s.lastClaimTimestamp = block.timestamp;

        emit Deposited(msg.sender, amount, referrer);
    }

    /**
     * @notice Claim ROI (1% of staked principal). Allowed only once per 24h.
     *
     * Emits a {RewardClaimed} event.
     */
    function claimROI() external {
        Stake storage s = stakes[msg.sender];
        require(s.principal > 0, "no stake");
        require(block.timestamp >= s.lastClaimTimestamp + CLAIM_INTERVAL, "claim too soon");

        uint256 reward = (s.principal * ROI_PERCENT_PER_24H) / ROI_DENOMINATOR;
        require(reward > 0, "reward zero");
        require(stakingToken.balanceOf(address(this)) >= reward, "contract insufficient balance");

        // Update timestamp before transferring to prevent reentrancy attacks
        s.lastClaimTimestamp = block.timestamp;

        bool sent = stakingToken.transfer(msg.sender, reward);
        require(sent, "reward transfer failed");

        emit RewardClaimed(msg.sender, reward);
    }

    /**
     * @notice Withdraw entire staked principal.
     *
     * @dev This does NOT automatically claim pending ROI.
     *      Users should call {claimROI} before withdrawal if desired.
     */
    function withdrawAll() external {
        Stake storage s = stakes[msg.sender];
        uint256 amount = s.principal;
        require(amount > 0, "no stake");

        // Reset user stake before transfer
        s.principal = 0;
        s.lastClaimTimestamp = 0;

        bool sent = stakingToken.transfer(msg.sender, amount);
        require(sent, "withdraw transfer failed");

        emit Withdrawn(msg.sender, amount);
    }

    // -----------------------------------------------------------------------
    // Owner functions
    // -----------------------------------------------------------------------

    /**
     * @notice Owner adds more tokens to the staking pool (for paying ROI/referrals).
     * @param amount Amount of tokens to add.
     *
     * Requirements:
     * - Owner must approve the contract for `amount` before calling.
     */
    function ownerAddFund(uint256 amount) external onlyOwner {
        require(amount > 0, "amount 0");
        bool sent = stakingToken.transferFrom(msg.sender, address(this), amount);
        require(sent, "add fund failed");
        emit OwnerAddFund(msg.sender, amount);
    }

    /**
     * @notice Owner recovers tokens from the contract (emergency or surplus funds).
     * @param amount Amount of tokens to recover.
     */
    function ownerRecoverTokens(uint256 amount) external onlyOwner {
        require(amount > 0, "amount 0");
        bool sent = stakingToken.transfer(owner, amount);
        require(sent, "recover failed");
        emit OwnerRecoveredTokens(owner, amount);
    }

    // -----------------------------------------------------------------------
    // View helpers
    // -----------------------------------------------------------------------

    /**
     * @notice Returns the remaining time (in seconds) until the user can next claim ROI.
     * @param user Address of the staker.
     * @return Time remaining (0 if claim is currently allowed).
     */
    function timeUntilNextClaim(address user) external view returns (uint256) {
        Stake storage s = stakes[user];
        if (s.principal == 0) return type(uint256).max;
        uint256 readyAt = s.lastClaimTimestamp + CLAIM_INTERVAL;
        if (block.timestamp >= readyAt) return 0;
        return readyAt - block.timestamp;
    }
}
