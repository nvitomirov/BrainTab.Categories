// Used only in the offline design preview and test fixtures.
const ids = ['city', 'country', 'mountain', 'animal', 'plant', 'object', 'name'];

export function language(locale: string, alphabet: string, labels: string) {
  return { locale, alphabet: alphabet.split(' '), columns: labels.split(' ').map((name, i) => ({ id: ids[i], name })) };
}

export const catalog = [
  language('sr-Latn', 'A B C Č Ć D Dž Đ E F G H I J K L Lj M N Nj O P R S Š T U V Z Ž',
    'Grad Država Planina Životinja Biljka Predmet Ime'),
  language('en', 'A B C D E F G H I J K L M N O P Q R S T U V W X Y Z',
    'City Country Mountain Animal Plant Object Name'),
];
