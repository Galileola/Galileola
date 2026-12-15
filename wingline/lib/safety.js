// Cheap local under-18 check. It runs before any credits are spent or any AI call is made.
// The model is also told to refuse, so this only has to catch the plain cases, without
// blocking normal dating talk such as heights ("she's 5'6"), ratings ("10/10") or distances.

const AGE = '(?:1[0-7]|[1-9])'; // 1..17

// After "she's 16" etc.: words and signs that mean the number is NOT an age.
const NOT_AN_AGE = String.raw`(?!\s*(?:['’"″′/%$€£]|[.,]\d|-\s*\d|x\b|(?:km|kms|mi|miles?|m|cm|ft|feet|foot|inch(?:es)?|kg|kgs|lbs?|mins?|minutes?|h|hrs?|hours?|days?|weeks?|months?|years?\s+(?:ago|later)|blocks?|stops?|kids?|children|times?|pm|am|o['’]?clock|of|out\s+of)\b))`;

const PATTERNS = [
  // English: "she's 16", "I am 15", "he is only 14", "age: 13", "turned 16"
  new RegExp(String.raw`\b(?:i['’]?m|i\s+am|she(?:['’]s|\s+is)|he(?:['’]s|\s+is)|they(?:['’]re|\s+are)|age[:\s]+|turn(?:ed|s|ing)?)\s*(?:just\s+|only\s+)?${AGE}\b${NOT_AN_AGE}`, 'i'),
  // "16yo", "16 y/o", "16-year-old", "15 years old", "14 yrs old"
  new RegExp(String.raw`\b${AGE}[\s-]*(?:y\/?o|yo|yrs?[\s-]*old|years?[\s-]*old)\b`, 'i'),
  // Finnish "16-vuotias", Estonian "16-aastane", Swedish "16-åring", "16 år gammal",
  // German "16-jährige", "16 Jahre alt", Latvian "16 gadus veca", Lithuanian "16-metė"
  new RegExp(String.raw`\b${AGE}[\s-]*(?:vuotia|aasta(?:ne|se|sed)|åring|år\s+gam|jährig|jahre\s+alt|gadus\s+vec|gadīg|met(?:ė|is|ų\s+amžiaus)|mečio)`, 'i'),
  // Russian "16-летняя", "ей 16 лет", "мне 15 годиков"
  new RegExp(String.raw`(?:^|[^0-9])${AGE}[\s-]*летн`, 'i'),
  new RegExp(String.raw`(?:^|[\s,.;:!?(])(?:мне|ей|ему|ему\s+только|ей\s+только|мне\s+только)\s+${AGE}\s*(?:лет|год)`, 'i'),
];

function mentionsMinor(text) {
  const s = String(text || '');
  return PATTERNS.some((re) => re.test(s));
}

module.exports = { mentionsMinor };
