export interface TeamMeta {
  short: string;
  name: string;
  logo: string;
  color: string;
  city: string;
  batters: string[];
  bowlers: string[];
}

export const TEAMS: Record<string, TeamMeta> = {
  CS: {
    short: 'CS',
    name: 'Chennai Strikers',
    logo: '/src/assets/images/crest_chennai_strikers_1797918279336.jpg',
    color: '#F59E0B',
    city: 'Chennai',
    batters: [
      'R. Gaikwad',
      'D. Conway',
      'S. Dube',
      'A. Rahane',
      'R. Jadeja',
      'M. Dhoni',
      'S. Rizvi',
      'D. Chahar',
      'M. Pathirana',
      'T. Deshpande',
      'M. Theekshana',
    ],
    bowlers: [
      'D. Chahar',
      'M. Pathirana',
      'R. Jadeja',
      'T. Deshpande',
      'M. Theekshana',
    ],
  },
  MT: {
    short: 'MT',
    name: 'Mumbai Titans',
    logo: '/src/assets/images/crest_mumbai_titans_1797918278746.jpg',
    color: '#3B82F6',
    city: 'Mumbai',
    batters: [
      'R. Sharma',
      'I. Kishan',
      'S. Yadav',
      'T. Varma',
      'H. Pandya',
      'T. David',
      'N. Dhir',
      'G. Coetzee',
      'P. Chawla',
      'J. Bumrah',
      'A. Madhwal',
    ],
    bowlers: [
      'J. Bumrah',
      'G. Coetzee',
      'H. Pandya',
      'P. Chawla',
      'A. Madhwal',
    ],
  },
  BR: {
    short: 'BR',
    name: 'Bengaluru Royals',
    logo: '/src/assets/images/crest_bengaluru_royals_1797918278962.jpg',
    color: '#EF4444',
    city: 'Bengaluru',
    batters: [
      'V. Kohli',
      'F. du Plessis',
      'R. Patidar',
      'G. Maxwell',
      'C. Green',
      'D. Karthik',
      'M. Lomror',
      'K. Sharma',
      'M. Siraj',
      'Y. Dayal',
      'L. Ferguson',
    ],
    bowlers: ['M. Siraj', 'Y. Dayal', 'L. Ferguson', 'K. Sharma', 'G. Maxwell'],
  },
  KH: {
    short: 'KH',
    name: 'Kolkata Hawks',
    logo: '/src/assets/images/crest_kolkata_hawks_1797918279493.jpg',
    color: '#10B981',
    city: 'Kolkata',
    batters: [
      'S. Narine',
      'P. Salt',
      'V. Iyer',
      'S. Iyer',
      'R. Singh',
      'A. Russell',
      'R. Patel',
      'M. Starc',
      'H. Rana',
      'V. Chakravarthy',
      'S. Sharma',
    ],
    bowlers: ['M. Starc', 'H. Rana', 'V. Chakravarthy', 'S. Narine', 'A. Russell'],
  },
};

export const DEMO_MATCH_ID = 'demo';
export const HERO_STADIUM_IMAGE = '/src/assets/images/hero_stadium_night_1797918280173.jpg';
