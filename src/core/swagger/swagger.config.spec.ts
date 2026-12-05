import { buildSwaggerConfig, isSwaggerEnabled } from './swagger.config';

describe('swagger.config', () => {
  describe('isSwaggerEnabled', () => {
    it('respects explicit boolean true/false regardless of NODE_ENV', () => {
      expect(isSwaggerEnabled('production', true)).toBe(true);
      expect(isSwaggerEnabled('development', false)).toBe(false);
      expect(isSwaggerEnabled('test', false)).toBe(false);
    });

    it('respects explicit string true/false values', () => {
      expect(isSwaggerEnabled('production', 'true')).toBe(true);
      expect(isSwaggerEnabled('development', 'false')).toBe(false);
      expect(isSwaggerEnabled('development', '0')).toBe(false);
    });

    it('defaults to enabled outside production when unset', () => {
      expect(isSwaggerEnabled('development', undefined)).toBe(true);
      expect(isSwaggerEnabled('test', undefined)).toBe(true);
      expect(isSwaggerEnabled('production', undefined)).toBe(false);
    });
  });

  describe('buildSwaggerConfig', () => {
    it('fills sensible defaults and applies overrides', () => {
      const defaults = buildSwaggerConfig();
      expect(defaults).toEqual({
        title: 'Quiz API',
        description: 'REST API for the quiz application',
        version: '1.0',
        servers: [],
      });

      const custom = buildSwaggerConfig({
        title: 'Custom API',
        version: '2.0',
        servers: ['https://api.example.com/api/v1'],
      });
      expect(custom.title).toBe('Custom API');
      expect(custom.version).toBe('2.0');
      expect(custom.servers).toEqual(['https://api.example.com/api/v1']);
    });
  });
});
