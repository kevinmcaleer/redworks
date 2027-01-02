import { LETTERS, type Involvement } from '../../utils/documents';

/** The RACI letters of one role. A dashed edge means somebody added it by hand. */
export function LetterMarks({ letters }: Pick<Involvement, 'letters'>) {
  return (
    <span className="doc-letters">
      {letters.map(({ letter, byHand }) => (
        <abbr
          key={letter}
          title={`${LETTERS[letter]}${byHand ? ', added by hand' : ''}`}
          className={`doc-letter is-${letter.toLowerCase()}${byHand ? ' is-by-hand' : ''}`}
        >
          {letter}
        </abbr>
      ))}
    </span>
  );
}
