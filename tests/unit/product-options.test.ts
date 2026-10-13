import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '../../web/src/api/client';
import { listAllProducts } from '../../web/src/api/catalog';

vi.mock('../../web/src/api/client', () => ({ apiRequest: vi.fn() }));

const request = vi.mocked(apiRequest);

describe('complete product options', () => {
  beforeEach(() => { request.mockReset(); });

  it('loads later pages, including a model ranked after the API limit of 100', async () => {
    const products = Array.from({ length: 233 }, (_, index) => ({
      id: index + 1,
      model: index === 113 ? 'MX2201' : `MODEL-${index + 1}`,
    }));
    request.mockImplementation(async (path) => {
      expect(path).toContain('pageSize=100');
      const query = new URL(path, 'https://example.test').searchParams;
      const page = Number(query.get('page'));
      expect(query.get('pageSize')).toBe('100');
      return {
        items: products.slice((page - 1) * 100, page * 100),
        total: products.length,
        page,
        pageSize: 100,
      };
    });
    const options = await listAllProducts();
    expect(options).toEqual(products);
    expect(options[113].model).toBe('MX2201');
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('preserves the requested catalog scope and reloads on the next invocation', async () => {
    request.mockResolvedValueOnce({ items: [{ id: 1 }], total: 1, page: 1, pageSize: 100 });
    request.mockResolvedValueOnce({ items: [{ id: 1 }, { id: 2 }], total: 2, page: 1, pageSize: 100 });
    expect(await listAllProducts({ includeInactive: true })).toEqual([{ id: 1 }]);
    expect(await listAllProducts({ includeInactive: true })).toEqual([{ id: 1 }, { id: 2 }]);
    expect(request).toHaveBeenNthCalledWith(2, '/api/v1/products?includeInactive=true&page=1&pageSize=100');
  });

  it('rejects a later-page failure instead of returning an incomplete catalog', async () => {
    request.mockResolvedValueOnce({ items: [{ id: 1 }], total: 133, page: 1, pageSize: 100 });
    request.mockRejectedValueOnce(new Error('产品列表读取失败'));
    await expect(listAllProducts()).rejects.toThrow('产品列表读取失败');
  });
});
