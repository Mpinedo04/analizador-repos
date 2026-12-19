import { ChevronDown, Languages } from 'lucide-react';
import { getLanguage, setLanguage, tr } from '../i18n';

export function LanguageSelector() {
  const language = getLanguage();
  return (
    <label className="rp-language" title={tr('Idioma')}>
      <Languages size={15} aria-hidden />
      <span aria-hidden>{language.toUpperCase()}</span>
      <ChevronDown size={12} aria-hidden />
      <select aria-label={tr('Idioma')} value={language}
        onChange={event => setLanguage(event.target.value === 'es' ? 'es' : 'en')}>
        <option lang="en" value="en">English</option>
        <option lang="es" value="es">Español</option>
      </select>
    </label>
  );
}
