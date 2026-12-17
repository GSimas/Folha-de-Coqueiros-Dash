import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RECURSOS } from '@/lib/preferencias';

/** Roda public/preferencias.js com um navegador mínimo e devolve os atributos aplicados. */
function aplicar(salvas: object, sistema = false): Record<string, string> {
  const dataset: Record<string, string> = {};
  new Function('window', 'document', 'localStorage', readFileSync('public/preferencias.js', 'utf8'))(
    { matchMedia: () => ({ matches: sistema }) },
    { documentElement: { dataset } },
    { getItem: () => JSON.stringify(salvas) },
  );
  return dataset;
}

it('a CSP libera só a pasta do VLibras no jsDelivr, nunca o CDN inteiro', () => {
  const origens = readFileSync('netlify.toml', 'utf8').match(/https:\/\/cdn\.jsdelivr\.net[^\s;"]*/g) ?? [];
  expect(new Set(origens)).toEqual(new Set(['https://cdn.jsdelivr.net/gh/spbgovbr-vlibras/']));
});

describe('preferências antes da primeira pintura', () => {
  it.each(Object.entries(RECURSOS))('%s: o script usa o mesmo atributo que a interface', (recurso, [atributo, ligado]) => {
    expect(aplicar({ [recurso]: true })[atributo]).toBe(ligado);
    expect(aplicar({ [recurso]: false }, true)[atributo]).toBe('normal');
    expect(aplicar({})[atributo]).toBe('normal');
  });

  it('contraste e movimento seguem o sistema sem escolha salva', () => {
    expect(aplicar({}, true)).toMatchObject({ contraste: 'alto', movimento: 'reduzido', guia: 'normal' });
  });
});
