// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract BEP20 is ERC20{
    constructor () ERC20( "BEP20" ,"BEP"){}

    function publicMint(address recipient,uint256 amount) public{
        _mint(recipient, amount);
    }

}