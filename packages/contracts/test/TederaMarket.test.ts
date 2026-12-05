import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";

// On Hedera, msg.value is in tinybars. Hardhat uses wei, but the contract
// math is unit-agnostic, so values here are written as "tinybars".
const HBAR = ethers.BigNumber.from(10).pow(8);
const ROLE_ISSUER = "0x5eeaf5602c75bf26e73b5206d0bd6ee82f621166255e5fd73cc06bc7bd84a95f";

async function setup(decimals = 0) {
  const [issuer, alice, bob, mallory] = await ethers.getSigners();
  const Token = await ethers.getContractFactory("MockATSEquity", issuer);
  const token = await Token.deploy(decimals);
  const Market = await ethers.getContractFactory("TederaMarket");
  const market = await Market.deploy();
  await token.grantRole(ROLE_ISSUER, market.address);
  return { issuer, alice, bob, mallory, token, market };
}

async function listed(decimals = 0) {
  const ctx = await setup(decimals);
  await ctx.market.connect(ctx.issuer).createListing(ctx.token.address, HBAR.mul(10), 1000, 0);
  return ctx;
}

describe("TederaMarket listings", () => {
  it("lets the token admin list without anyone else's approval", async () => {
    const { market, token, issuer } = await setup();
    await expect(market.createListing(token.address, HBAR.mul(10), 1000, 0))
      .to.emit(market, "ListingCreated")
      .withArgs(token.address, issuer.address, HBAR.mul(10), 1000, 0);
    const l = await market.listings(token.address);
    expect(l.issuer).to.equal(issuer.address);
    expect(await market.isSaleOpen(token.address)).to.equal(true);
  });

  it("rejects listings from non-admins of the token", async () => {
    const { market, token, mallory } = await setup();
    await expect(
      market.connect(mallory).createListing(token.address, HBAR, 10, 0),
    ).to.be.revertedWithCustomError(market, "NotTokenAdmin");
  });

  it("requires the market to hold the ATS issuer role", async () => {
    const [issuer] = await ethers.getSigners();
    const token = await (await ethers.getContractFactory("MockATSEquity", issuer)).deploy(0);
    const market = await (await ethers.getContractFactory("TederaMarket")).deploy();
    await expect(market.createListing(token.address, HBAR, 10, 0)).to.be.revertedWithCustomError(
      market,
      "MarketNotIssuer",
    );
  });

  it("prevents duplicate listings and lets only the issuer update", async () => {
    const { market, token, mallory } = await listed();
    await expect(market.createListing(token.address, HBAR, 10, 0)).to.be.revertedWithCustomError(
      market,
      "ListingExists",
    );
    await expect(
      market.connect(mallory).updateListing(token.address, HBAR, 0, false),
    ).to.be.revertedWithCustomError(market, "NotListingIssuer");
    await market.updateListing(token.address, HBAR.mul(12), 0, false);
    expect(await market.isSaleOpen(token.address)).to.equal(false);
  });
});

describe("TederaMarket purchases", () => {
  it("mints shares on purchase, refunds overpayment and credits the issuer", async () => {
    const { market, token, issuer, alice } = await listed();
    const cost = await market.quote(token.address, 3);
    expect(cost).to.equal(HBAR.mul(30));

    await expect(market.connect(alice).buy(token.address, 3, { value: cost.add(HBAR) }))
      .to.emit(market, "SharesPurchased")
      .withArgs(token.address, alice.address, 3, cost);

    expect(await token.balanceOf(alice.address)).to.equal(3);
    expect(await token.totalSupply()).to.equal(3);
    expect(await ethers.provider.getBalance(market.address)).to.equal(cost);
    expect(await market.proceeds(issuer.address)).to.equal(cost);

    await expect(() => market.connect(issuer).withdrawProceeds()).to.changeEtherBalance(issuer, cost);
    expect(await market.proceeds(issuer.address)).to.equal(0);
  });

  it("scales whole shares by the token's decimals", async () => {
    const { market, token, alice } = await listed(6);
    await market.connect(alice).buy(token.address, 2, { value: HBAR.mul(20) });
    expect(await token.balanceOf(alice.address)).to.equal(2_000_000);
  });

  it("rejects underpayment, oversell and closed sales", async () => {
    const { market, token, alice } = await listed();
    await expect(
      market.connect(alice).buy(token.address, 1, { value: HBAR.mul(9) }),
    ).to.be.revertedWithCustomError(market, "InsufficientPayment");
    await expect(
      market.connect(alice).buy(token.address, 1001, { value: HBAR.mul(10010) }),
    ).to.be.revertedWithCustomError(market, "NotEnoughShares");
    await market.updateListing(token.address, HBAR.mul(10), 0, false);
    await expect(
      market.connect(alice).buy(token.address, 1, { value: HBAR.mul(10) }),
    ).to.be.revertedWithCustomError(market, "SaleClosed");
  });

  it("closes the sale after its deadline", async () => {
    const { market, token, alice } = await setup();
    const end = (await time.latest()) + 3600;
    await market.createListing(token.address, HBAR, 10, end);
    await time.increaseTo(end + 1);
    await expect(
      market.connect(alice).buy(token.address, 1, { value: HBAR }),
    ).to.be.revertedWithCustomError(market, "SaleClosed");
  });

  it("lets the token's compliance rules block a buyer", async () => {
    const { market, token, mallory } = await listed();
    await token.setBlocked(mallory.address, true);
    await expect(
      market.connect(mallory).buy(token.address, 1, { value: HBAR.mul(10) }),
    ).to.be.revertedWith("compliance: blocked");
  });
});

describe("TederaMarket dividends", () => {
  async function withDividend() {
    const ctx = await listed();
    const { market, token, alice, bob } = ctx;
    await market.connect(alice).buy(token.address, 30, { value: HBAR.mul(300) });
    await market.connect(bob).buy(token.address, 10, { value: HBAR.mul(100) });

    const now = await time.latest();
    const recordDate = now + 100;
    const executionDate = now + 200;
    // 0.5 HBAR per share, expressed with 8 decimals like the SDK does for HBAR amounts
    await token.setDividend(recordDate, executionDate, 50_000_000, 8);
    const dividendId = 1;
    return { ...ctx, recordDate, executionDate, dividendId };
  }

  it("pays each holder from the record-date snapshot", async () => {
    const { market, token, issuer, alice, bob, recordDate, executionDate, dividendId } = await withDividend();
    await market.connect(issuer).fundDividend(token.address, dividendId, { value: HBAR.mul(20) });

    await time.increaseTo(recordDate);
    await token.takeSnapshot(dividendId);
    expect(await market.dividendOwed(token.address, dividendId, alice.address)).to.equal(HBAR.mul(15));
    expect(await market.claimable(token.address, dividendId, alice.address)).to.equal(0); // before execution

    await expect(market.connect(alice).claimDividend(token.address, dividendId)).to.be.revertedWithCustomError(
      market,
      "TooEarly",
    );

    await time.increaseTo(executionDate);
    expect(await market.claimable(token.address, dividendId, alice.address)).to.equal(HBAR.mul(15));
    await expect(() => market.connect(alice).claimDividend(token.address, dividendId)).to.changeEtherBalance(
      alice,
      HBAR.mul(15),
    );
    await expect(() => market.connect(bob).claimDividend(token.address, dividendId)).to.changeEtherBalance(
      bob,
      HBAR.mul(5),
    );
    const pool = await market.dividendPool(token.address, dividendId);
    expect(pool.paid).to.equal(HBAR.mul(20));
  });

  it("blocks the transfer-and-claim-again attack", async () => {
    const { market, token, issuer, alice, mallory, recordDate, executionDate, dividendId } = await withDividend();
    await market.connect(issuer).fundDividend(token.address, dividendId, { value: HBAR.mul(20) });
    await time.increaseTo(recordDate);
    await token.takeSnapshot(dividendId);
    await time.increaseTo(executionDate);

    await market.connect(alice).claimDividend(token.address, dividendId);
    await expect(market.connect(alice).claimDividend(token.address, dividendId)).to.be.revertedWithCustomError(
      market,
      "NothingToClaim",
    );

    // Alice moves her shares to a fresh wallet after the record date.
    await token.connect(alice).transfer(mallory.address, 30);
    expect(await market.claimable(token.address, dividendId, mallory.address)).to.equal(0);
    await expect(market.connect(mallory).claimDividend(token.address, dividendId)).to.be.revertedWithCustomError(
      market,
      "NothingToClaim",
    );
  });

  it("refuses to pay more than was funded", async () => {
    const { market, token, issuer, alice, recordDate, executionDate, dividendId } = await withDividend();
    await market.connect(issuer).fundDividend(token.address, dividendId, { value: HBAR.mul(10) });
    await time.increaseTo(recordDate);
    await token.takeSnapshot(dividendId);
    await time.increaseTo(executionDate);
    await expect(market.connect(alice).claimDividend(token.address, dividendId)).to.be.revertedWithCustomError(
      market,
      "DividendUnderfunded",
    );
  });

  it("only lets the listing issuer fund and reclaim, and only after the grace period", async () => {
    const { market, token, issuer, alice, mallory, recordDate, executionDate, dividendId } = await withDividend();
    await expect(
      market.connect(mallory).fundDividend(token.address, dividendId, { value: HBAR }),
    ).to.be.revertedWithCustomError(market, "NotListingIssuer");

    await market.connect(issuer).fundDividend(token.address, dividendId, { value: HBAR.mul(20) });
    await time.increaseTo(recordDate);
    await token.takeSnapshot(dividendId);
    await time.increaseTo(executionDate);
    await market.connect(alice).claimDividend(token.address, dividendId);

    await expect(market.connect(issuer).reclaimUnclaimed(token.address, dividendId)).to.be.revertedWithCustomError(
      market,
      "TooEarly",
    );
    await time.increase(365 * 24 * 3600);
    await expect(() => market.connect(issuer).reclaimUnclaimed(token.address, dividendId)).to.changeEtherBalance(
      issuer,
      HBAR.mul(5),
    );
    await expect(market.connect(alice).claimDividend(token.address, dividendId)).to.be.revertedWithCustomError(
      market,
      "NothingToClaim",
    );
  });

  it("claims several dividends in one transaction and skips already-claimed ones", async () => {
    const { market, token, issuer, alice, recordDate, executionDate } = await withDividend();
    await token.setDividend(recordDate, executionDate, 100_000_000, 8); // id 2: 1 HBAR/share
    await market.connect(issuer).fundDividend(token.address, 1, { value: HBAR.mul(20) });
    await market.connect(issuer).fundDividend(token.address, 2, { value: HBAR.mul(40) });
    await time.increaseTo(recordDate);
    await token.takeSnapshot(1);
    await token.takeSnapshot(2);
    await time.increaseTo(executionDate);

    await market.connect(alice).claimDividend(token.address, 1);
    await expect(() => market.connect(alice).claimDividends(token.address, [1, 2])).to.changeEtherBalance(
      alice,
      HBAR.mul(30),
    );
  });
});
