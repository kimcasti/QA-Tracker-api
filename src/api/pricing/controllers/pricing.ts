import { getExchangeRate, getGrowthPricing } from '../../../utils/exchange-rate';

export default {
  async growth(ctx) {
    const rate = await getExchangeRate();
    const growth = getGrowthPricing(rate);
    ctx.set('Cache-Control', growth.exchangeRate ? 'public, max-age=3600' : 'no-store');
    ctx.body = { data: { growth } };
  },
};
