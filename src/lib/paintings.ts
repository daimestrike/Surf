/**
 * Картины для шапки дашборда. Все — общественное достояние, оригиналы с
 * Wikimedia Commons (поле file — имя файла там). Копии лежат у нас в
 * public/paintings/NN.jpg, сжатые до 1400px: с Commons они шли по 1–2 МБ
 * и по несколько секунд, и шапка успевала показать чёрную подложку.
 *
 * Выбирается случайно при каждой загрузке страницы — см. pickPainting.
 */
export interface Painting {
  /** Путь в public/ */
  src: string;
  artist: string;
  title: string;
  year: string;
  file: string;
}

const PAINTINGS: Painting[] = [
  { src: "/paintings/01.jpg", artist: "Клод Моне", title: "Водяные лилии", year: "1906", file: "Claude Monet - Water Lilies - 1906, Ryerson.jpg" },
  { src: "/paintings/02.jpg", artist: "Клод Моне", title: "Впечатление. Восходящее солнце", year: "1872", file: "Claude Monet, Impression, soleil levant.jpg" },
  { src: "/paintings/03.jpg", artist: "Клод Моне", title: "Дама с зонтиком", year: "1875", file: "Claude Monet - Woman with a Parasol - Madame Monet and Her Son - Google Art Project.jpg" },
  { src: "/paintings/04.jpg", artist: "Клод Моне", title: "Сад в Сент-Адресс", year: "1867", file: "Claude Monet - Jardin à Sainte-Adresse.jpg" },
  { src: "/paintings/05.jpg", artist: "Клод Моне", title: "Поле маков", year: "1873", file: "Claude Monet - Poppy Field - Google Art Project.jpg" },
  { src: "/paintings/06.jpg", artist: "Пьер Огюст Ренуар", title: "Завтрак гребцов", year: "1881", file: "Pierre-Auguste Renoir - Luncheon of the Boating Party - Google Art Project.jpg" },
  { src: "/paintings/07.jpg", artist: "Пьер Огюст Ренуар", title: "Бал в Мулен де ла Галетт", year: "1876", file: "Auguste Renoir - Dance at Le Moulin de la Galette - Google Art Project.jpg" },
  { src: "/paintings/08.jpg", artist: "Камиль Писсарро", title: "Бульвар Монмартр весной", year: "1897", file: "Camille Pissarro - Boulevard Montmartre, Spring - Google Art Project.jpg" },
  { src: "/paintings/09.jpg", artist: "Альфред Сислей", title: "Снег в Лувесьенне", year: "1878", file: "Alfred Sisley - Snow at Louveciennes - Google Art Project.jpg" },
  { src: "/paintings/10.jpg", artist: "Эдгар Дега", title: "Балетный класс", year: "1874", file: "Edgar Degas - The Ballet Class - Google Art Project.jpg" },
  { src: "/paintings/11.jpg", artist: "Берта Моризо", title: "Колыбель", year: "1872", file: "Berthe Morisot - Le berceau.jpg" },
  { src: "/paintings/12.jpg", artist: "Мэри Кассат", title: "Купание ребёнка", year: "1893", file: "Mary Cassatt - The Child's Bath - Google Art Project.jpg" },
  { src: "/paintings/13.jpg", artist: "Гюстав Кайботт", title: "Парижская улица в дождливый день", year: "1877", file: "Gustave Caillebotte - Paris Street; Rainy Day - Google Art Project.jpg" },
  { src: "/paintings/14.jpg", artist: "Эдуард Мане", title: "Завтрак на траве", year: "1863", file: "Édouard Manet - Le Déjeuner sur l'herbe.jpg" },
  { src: "/paintings/15.jpg", artist: "Поль Сезанн", title: "Гора Сент-Виктуар", year: "1887", file: "Paul Cézanne - Mont Sainte-Victoire - Google Art Project.jpg" },
  { src: "/paintings/16.jpg", artist: "Жорж Сёра", title: "Воскресный день на острове Гранд-Жатт", year: "1886", file: "Georges Seurat - A Sunday on La Grande Jatte -- 1884 - Google Art Project.jpg" },
  { src: "/paintings/17.jpg", artist: "Винсент Ван Гог", title: "Звёздная ночь", year: "1889", file: "Vincent van Gogh - Starry Night - Google Art Project.jpg" },
  { src: "/paintings/18.jpg", artist: "Винсент Ван Гог", title: "Пшеничное поле с кипарисами", year: "1889", file: "Vincent van Gogh - Wheat Field with Cypresses - Google Art Project.jpg" },
  { src: "/paintings/19.jpg", artist: "Винсент Ван Гог", title: "Цветущие ветки миндаля", year: "1890", file: "Vincent van Gogh - Almond blossom - Google Art Project.jpg" },
  { src: "/paintings/20.jpg", artist: "Джордж Иннесс", title: "Жатва в долине Делавэр", year: "1867", file: "Harvest_Scene_in_the_Delaware_Valley_A23245.jpg" },
];

export function paintingUrl(p: Painting): string {
  return p.src;
}

/** Откуда скачан оригинал — чтобы обновить копию или проверить лицензию */
export function paintingSource(p: Painting): string {
  return `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(p.file)}`;
}

/** Случайная картина; не та же, что в прошлый раз, если передать её */
export function pickPainting(except?: Painting | null): Painting {
  const pool = except ? PAINTINGS.filter(p => p.file !== except.file) : PAINTINGS;
  return pool[Math.floor(Math.random() * pool.length)];
}

export const PAINTINGS_COUNT = PAINTINGS.length;
