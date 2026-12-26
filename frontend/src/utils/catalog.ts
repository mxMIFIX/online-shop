import type { ProductDto } from '../../../shared/dto';

export const colors = ['Лавандовий', 'Блакитний', 'Рожевий', 'М’ятний'];
export const swatches = ['#b49adf', '#85bcea', '#e69abd', '#72c9af'];
type Tone = [name: string, hue: number, saturation: number, brightness: number];
const tones: Record<number, Tone[]> = {
    101: [['Графіт', 0, 0, 0.46], ['Лід', -60, 0.55, 1.16], ['Фісташка', -167, 1.6, 1.04]],
    201: [['Пісочний', 131, 1.4, 1.05], ['Шавлія', -153, 0.84, 0.86], ['Бордо', 91, 2, 0.57]],
    203: [['Кобальт', -33, 3.7, 0.78], ['Кораловий', 100, 3.1, 1], ['Лайм', -176, 3, 1.07]],
    205: [['Перлинний', 0, 0.07, 1.18], ['Персиковий', 115, 1.85, 1.07], ['Бузковий', 28, 2.4, 0.89]],
    207: [['Сріблястий', 0, 0, 0.9], ['Бірюза', -96, 2, 0.93], ['Мандарин', 121, 3.6, 1]],
    210: [['Хакі', 170, 1, 0.68], ['Джинсовий', -49, 1.7, 0.71], ['Теракота', 109, 2.3, 0.81]],
    212: [['Лимонний', 152, 3, 1.13], ['Малина', 75, 3, 0.87], ['Смарагд', -119, 2.7, 0.73]],
};

export function tint(base: number, shade: number) {
    const tone = tones[base]?.[shade - 4];
    if (!tone) return ['none', 'hue-rotate(-55deg) saturate(1.28)', 'hue-rotate(63deg) saturate(1.26)', 'hue-rotate(-118deg) saturate(1.25)'][shade] ?? 'none';
    const [, hue, saturation, brightness] = tone;
    return `hue-rotate(${hue}deg) saturate(${saturation}) brightness(${brightness})`;
}

export function colorNames(base: number) {
    return [...colors, ...(tones[base] ?? []).map(t => t[0])];
}

const legacy: Record<number, number> = { 601: 10501, 602: 10512, 603: 10523 };
const specs: Record<number, string[]> = {
    101: ['Стандарт'],
    105: ['M', 'L', 'XL'],
    201: ['13″', '14″', '16″'],
    203: ['Стандарт'],
    205: ['Стандарт'],
    207: ['1 м', '2 м', '3 м'],
    210: ['S', 'M', 'L'],
    212: ['Стандарт'],
};

export function model(id: string) {
    const num = /^00000000-0000-4000-8000-\d{12}$/.test(id) ? Number(id.slice(-12)) : 0;
    const code = legacy[num] ?? num;
    const base = code > 10000 ? Math.floor(code / 100) : code;
    const shade = code === base ? 0 : code % 10;
    const sizes = specs[base] ?? [];
    const size = sizes[code === base ? 0 : Math.floor(code / 10) % 10];
    return { base, shade, size, sizes };
}

export function label(id: string, title: string) {
    const { base, shade, size } = model(id);
    if (!size || title.includes(' · ')) return title;
    return [title, size === 'Стандарт' ? '' : size, colorNames(base)[shade]].filter(Boolean).join(' · ');
}

export function choices(product: ProductDto) {
    const { base, size, sizes } = model(product.id);
    const options = [
        { ...product, size: size ?? 'Стандарт', color: size ? colors[0] : 'Базовий' },
        ...(product.variants ?? []),
    ];
    const availableSizes = [...new Set(options.map(o => o.size))];
    availableSizes.sort((a,b) => sizes.indexOf(a) - sizes.indexOf(b));
    const shades = [...new Set(options.map(o => o.color))];
    const order = [...colorNames(base).slice(4), ...colors];
    shades.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    return { options, availableSizes, shades };
}

const categories: Record<string, number[]> = {
    'Аудіо': [103,104,202,205,212],
    'Для роботи': [101,102,204,206,209,213],
    'Ігри': [101,102,103,105,203],
    'Фото й відео': [106,208,211],
    'Аксесуари': [105,201,204,207,209,210,213],
};
export const groups = ['Усі', ...Object.keys(categories)];
const keywords: Record<number, string> = {
    101:'клавіатура механічна',102:'мишка бездротова миша',103:'навушники ігрові',
    104:'мікрофон',105:'килимок для миші',106:'вебкамера веб камера',
    201:'чохол для ноутбука',202:'колонка акустика динамік',203:'геймпад контролер джойстик',
    204:'підставка для ноутбука',205:'навушники бездротові вкладиші',206:'графічний планшет стилус',
    207:'кабель зарядка type c',208:'домашня камера відеонагляд',209:'хаб перехідник адаптер',
    210:'органайзер сумка',211:'фотоапарат камера',212:'портативна колонка bluetooth',
    213:'зовнішній накопичувач диск сховище пам’ять 1 тб 1tb usb-c',
};

export function matches(product: ProductDto, group: string, query: string) {
    const { base } = model(product.id);
    if (group !== 'Усі' && !categories[group]?.includes(base)) return false;
    const text = (product.title + ' ' + (keywords[base] ?? '')).toLowerCase();
    return query.toLowerCase().trim().split(/\s+/).every(word => text.includes(word));
}
