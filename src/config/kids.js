// Kids profiles: what a kids profile may watch ("up to PG").
// The client adds ?kids=1 to catalogue requests while a kids profile is in use.

// US age ratings allowed in a kids profile
const KIDS_MOVIE_RATINGS = ["G", "PG"];
const KIDS_TV_RATINGS = ["TV-Y", "TV-Y7", "TV-G", "TV-PG"];

// TMDB genres that mark family content (used where ratings can't be filtered, e.g. TV discover and search)
const KIDS_MOVIE_GENRES = [16, 10751]; // Animation, Family
const KIDS_TV_GENRES = [10762, 10751]; // Kids, Family (not Animation: lots of adult cartoons)
// TV genres left out of kids rows: Crime, Drama, War & Politics
const KIDS_TV_EXCLUDED_GENRES = [80, 18, 10768];

// Members' own movies shown to kids
const KIDS_MEMBER_GENRES = ["Animation"];

const isKidsRequest = (req) => req.query.kids === "1";

module.exports = {
  KIDS_MOVIE_RATINGS,
  KIDS_TV_RATINGS,
  KIDS_MOVIE_GENRES,
  KIDS_TV_GENRES,
  KIDS_TV_EXCLUDED_GENRES,
  KIDS_MEMBER_GENRES,
  isKidsRequest,
};
