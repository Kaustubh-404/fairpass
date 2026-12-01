import { IS_LOCAL, IS_TESTNET, PAY_SYMBOL } from '../env';
import { useT } from '../i18n';
import { href } from '../lib/router';

/** Plain answers for people new to wallets. Every fact here comes from how FairPass works. */
export default function Help() {
  const t = useT();
  const usd = IS_TESTNET ? t(`test dollars (${PAY_SYMBOL})`, `测试美元（${PAY_SYMBOL}）`) : t(`US dollars (${PAY_SYMBOL})`, `美元（${PAY_SYMBOL}）`);
  return (
    <div className="wrap" style={{ maxWidth: 760 }}>
      <div className="page-head">
        <h1>{t('How FairPass works', 'FairPass 怎么用')}</h1>
        <p>{t('Short answers to what people ask before their first ticket.', '买第一张票之前，大家常问的几个问题。')}</p>
      </div>
      <div className="faq prose">
        {IS_TESTNET && (
          <section aria-labelledby="q-test">
            <h2 id="q-test">{t('Is this real money?', '这是真钱吗？')}</h2>
            <p>
              {t(
                `No. This is the X Layer test network. Tickets are paid in ${PAY_SYMBOL}, a test dollar with no value. After you connect a wallet, open the wallet menu and tap Get test dollars.`,
                `不是。这是 X Layer 测试网。门票用 ${PAY_SYMBOL} 支付，这是一种没有价值的测试美元。连接钱包后，打开钱包菜单，点“领取测试美元”。`,
              )}
              {IS_LOCAL && t(' On this local fork, the dev wallet can be funded from the same menu.', ' 在本地分叉链上，也可以在同一菜单给开发钱包充值。')}
            </p>
          </section>
        )}
        <section aria-labelledby="q-usdt">
          <h2 id="q-usdt">{IS_TESTNET ? t(`What is ${PAY_SYMBOL}?`, `${PAY_SYMBOL} 是什么？`) : t('What is USDT0?', 'USDT0 是什么？')}</h2>
          <p>
            {IS_TESTNET
              ? t(
                  `A test dollar used only on the test network. On the real FairPass, tickets are paid in digital US dollars (USDT0, USDG or USDC) where 1 = 1 US dollar.`,
                  `只在测试网使用的测试美元。正式版 FairPass 用数字美元（USDT0、USDG 或 USDC）支付，1 枚 = 1 美元。`,
                )
              : t(
                  'A digital US dollar (a stablecoin): 1 USDT0 = 1 US dollar. It lives on X Layer, the network FairPass runs on. Some organizers price in USDG or USDC instead, which are also digital dollars. You need enough in your wallet for the ticket, and nothing else.',
                  '一种数字美元（稳定币）：1 USDT0 = 1 美元。它在 X Layer 上，也就是 FairPass 运行的网络。有些主办方用 USDG 或 USDC 定价，它们也是数字美元。钱包里有够买票的钱就行，别的都不需要。',
                )}
          </p>
        </section>
        <section aria-labelledby="q-wallet">
          <h2 id="q-wallet">{t('What will my wallet ask?', '钱包会让我做什么？')}</h2>
          <p>
            {t(
              `To buy, your wallet shows a signature request that approves paying the exact ticket price in ${usd} to FairPass. It is a signature, not a transaction, so there is no gas to pay: FairPass sends it to X Layer and pays the tiny network fee. The signature only works for that exact purchase.`,
              `买票时，钱包会弹出一个签名请求，批准向 FairPass 支付准确的票价（${usd}）。这是签名，不是交易，所以不用付 gas：由 FairPass 把它发到 X Layer 并支付极少的网络手续费。这个签名只对这一笔购买有效。`,
            )}
          </p>
          <p>
            {t(
              'Selling, giving a ticket away, refunding and the door pass are signatures too. Only organizer actions, like creating an event or adding a door device, need a little OKB for gas.',
              '转售、赠票、退款和入场码也都是签名。只有主办方的操作（比如创建活动、添加检票设备）需要少量 OKB 作为 gas。',
            )}
          </p>
        </section>
        <section aria-labelledby="q-cancel">
          <h2 id="q-cancel">{t('What if the show is cancelled or moved?', '演出取消或改期怎么办？')}</h2>
          <p>
            {t(
              'Your money waits in escrow until the show is over, so it is still there. If the organizer cancels, every unused ticket can be refunded in full from My tickets. If they move the date by more than the number of days they locked in, refunds open until the new start.',
              '票款一直托管到演出结束，所以钱还在。如果主办方取消，所有未使用的票都可以在“我的票”中全额退款。如果改期超过主办方锁定的天数，在新开场前都可以退款。',
            )}
          </p>
        </section>
        <section aria-labelledby="q-sell">
          <h2 id="q-sell">{t('How do I sell a ticket I can’t use?', '用不上的票怎么卖？')}</h2>
          <p>
            {t(
              'Open it in My tickets and choose Sell. You can ask up to the resale cap the organizer locked (each event page shows it); the Resale chip refuses anything higher. You receive your price minus a 1% FairPass fee and the organizer’s share, if they set one. You can also give it to a friend for free.',
              '在“我的票”中打开它，选择“转售”。售价最高到主办方锁定的转售上限（每个活动页面都有写）；转售芯片会拒绝任何更高的价格。你收到的是售价减去 1% FairPass 手续费和主办方分成（如果有）。你也可以免费送给朋友。',
            )}
          </p>
        </section>
        <section aria-labelledby="q-door">
          <h2 id="q-door">{t('How do I get in?', '怎么入场？')}</h2>
          <p>
            {t(
              'At the door, open your ticket and tap Show door pass. Your wallet confirms (free), and a QR code appears that works for 10 minutes. Staff scan it, and each ticket gets in once. A screenshot is useless a few minutes later.',
              '到门口时打开你的票，点“显示入场码”。在钱包里确认（免费）后会出现一个 10 分钟内有效的二维码。检票人员扫码后入场，每张票只能入场一次。截图几分钟后就失效。',
            )}
          </p>
        </section>
        <section aria-labelledby="q-chip">
          <h2 id="q-chip">{t('What is a rule chip?', '规则芯片是什么？')}</h2>
          <p>
            {t(
              'A small public logic circuit on X Layer (a TapeOut chip) that makes one decision: may this sale, resale, refund or door entry go ahead. FairPass asks the chip every time and cannot overrule it, and nobody can edit a chip, not the organizer and not FairPass. That is why the rules you see when you buy are the rules you get.',
              'X Layer 上一个公开的小型逻辑电路（TapeOut 芯片），只做一个判断：这次售票、转售、退款或入场能否进行。FairPass 每次都会询问芯片，而且不能推翻它；谁都不能修改芯片，主办方不能，FairPass 也不能。所以你买票时看到的规则，就是你得到的规则。',
            )}{' '}
            <a href={href('/verify')}>{t('Check the chips yourself', '自己验证芯片')}</a>
          </p>
        </section>
        <section aria-labelledby="q-fees">
          <h2 id="q-fees">{t('What does it cost?', '要收多少钱？')}</h2>
          <p>
            {t(
              'Buyers pay the ticket price and nothing else: no booking fee and no gas. Organizers pay 1% of their payout, only for events that happened. Sellers pay 1% of a resale.',
              '买家只付票价：没有订票费，也没有 gas。主办方只为真正举办的活动支付结算款的 1%。转售时卖家支付售价的 1%。',
            )}
          </p>
        </section>
      </div>
      <p style={{ marginTop: '2rem' }}>
        <a className="btn btn--primary" href={href('/events')}>
          {t('Find an event', '找活动')}
        </a>
      </p>
    </div>
  );
}
