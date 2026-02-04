// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IUniswapV2Pair {
    function swap(uint amount0Out, uint amount1Out, address to, bytes calldata data) external;
    function getReserves() external view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast);
}

interface IERC20 {
    function transfer(address to, uint256 value) external returns (bool);
    function deposit() external payable;
    function balanceOf(address account) external view returns (uint256); // Fixed: Added missing function
}

contract Executor {
    address private immutable owner;
    // Fixed: Checksummed address to satisfy Solc 0.8.33
    address private constant WETH = 0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9; 

    constructor() {
        owner = msg.sender;
    }

    receive() external payable {}

    function performSandwich(address pair, address tokenOut, uint256 amountIn) external {
        require(msg.sender == owner, "!");

        if (amountIn > 0) {
            IERC20(WETH).deposit{value: amountIn}();
            IERC20(WETH).transfer(pair, amountIn);
        }

        (uint112 res0, uint112 res1, ) = IUniswapV2Pair(pair).getReserves();
        
        bool isWethToken0 = WETH < tokenOut;
        (uint112 reserveIn, uint112 reserveOut) = isWethToken0 ? (res0, res1) : (res1, res0);
        
        uint256 amountInWithFee = amountIn * 997;
        uint256 amountOut = (amountInWithFee * reserveOut) / (reserveIn * 1000 + amountInWithFee);

        uint256 amount0Out = isWethToken0 ? 0 : amountOut;
        uint256 amount1Out = isWethToken0 ? amountOut : 0;

        IUniswapV2Pair(pair).swap(amount0Out, amount1Out, address(this), "");
    }

    function withdraw(address token) external {
        require(msg.sender == owner);
        if (token == address(0)) {
            // Fixed: Replaced deprecated .transfer() with .call()
            (bool success, ) = payable(owner).call{value: address(this).balance}("");
            require(success, "ETH transfer failed");
        } else {
            uint256 bal = IERC20(token).balanceOf(address(this));
            IERC20(token).transfer(owner, bal);
        }
    }
}
