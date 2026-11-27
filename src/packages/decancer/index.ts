import limax from 'limax';
import unorm from 'unorm';

const options = {
    tone: false,
    separateNumbers: false,
    separateApostrophes: false,
    maintainCase: true,
    custom: Array.from('., !\'"?0123456789'),
    replacement: '\0'
} as const;

export default function decancer(text: string): string {
    return unorm.nfkd(text)
        .replace(/[^ ]+/g, text => limax(text, options))
        .replaceAll('\0', '');
}
