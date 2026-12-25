/**
 * Display names of the washer's programs. The command always carries the original value; unknown names are shown as the machine reports them.
 * Descriptions say only what the program name itself says: no durations, temperatures or load weights (those are not confirmed for this model).
 */
const PROGRAMS: Record<string, [ru: string, hint?: string]> = {
  Mixture: ['Смешанные ткани'], Quick: ['Быстрая стирка'], Delicate: ['Деликатная стирка', 'Для деликатных тканей.'],
  'Heavy Wash': ['Стирка объёмных вещей', 'Для объёмных вещей. Не то же самое, что «Интенсивная стирка».'], 'Rinse & Spin': ['Полоскание и отжим', 'Без стирки: только полоскание и отжим.'],
  'Spin Only': ['Только отжим', 'Без стирки: только отжим.'], Intensive: ['Интенсивная стирка', 'Для сильно загрязнённых вещей.'], 'Baby Care': ['Детская одежда'],
  'Tub Clean': ['Очистка барабана', 'Обслуживание машины, бельё загружать не нужно.'], Wool: ['Шерсть'], Down: ['Пуховые изделия'], Cotton: ['Хлопок'], Synthetic: ['Синтетика'],
  Underwear: ['Нижнее бельё'], 'High Temp': ['Высокотемпературная стирка', 'Стирка при повышенной температуре.'], Waterproof: ['Водоотталкивающая одежда'],
  Smart: ['Умная стирка', 'Автоматический подбор параметров стирки для повседневной одежды.'], Sports: ['Спортивная одежда'], 'New Clothes': ['Новая одежда'], Silk: ['Шёлк'], Jeans: ['Джинсы'],
  Hygiene: ['Гигиеническая стирка', 'Стирка с упором на гигиену. Не то же самое, что «Высокотемпературная стирка».'], 'Aromatherapy Wash': ['Стирка с ароматизацией'],
  'Dry Only': ['Только сушка', 'Без стирки: только сушка.'], Refresh: ['Освежение паром'], 'My Time': ['Стирка по заданному времени'], Shirt: ['Рубашки'],
  'Wash & Dry': ['Стирка и сушка', 'Стирка с последующей сушкой.'], Bedding: ['Постельное бельё', 'Для постельного белья.'], Headscarf: ['Платки и головные уборы'],
  Favorite: ['Избранная программа'], 'Cold Wash': ['Холодная стирка'],
};
const key = (v: string) => v.trim().replace(/\s+/g, ' ');
export const programLabel = (v: string | null | undefined) => (v ? PROGRAMS[key(v)]?.[0] ?? v : v);
export const programHint = (v: string | null | undefined) => (v ? PROGRAMS[key(v)]?.[1] ?? null : null);
