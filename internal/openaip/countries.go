package openaip

import (
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// icaoCountries maps the nationality letters of ICAO location indicators
// to ISO 3166-1 alpha-2 country codes, as openAIP names countries.
//
// ICAO Doc 7910 (Location Indicators) gives each State, or territory, the
// first one or two letters of its indicators: the first letter is a
// region (K the contiguous USA, C Canada, Y Australia, U the former USSR,
// Z China, and so on), the second, where the region holds several States,
// the State. A few States share two letters, told apart by the third or
// fourth letter, e.g. FMC Comoros, FME Réunion and the rest of FM
// Madagascar, or UTA Turkmenistan and UTD Tajikistan in UT Uzbekistan:
// those come as three or four letters, and the longest prefix that
// matches wins. Kosovo is XK, which openAIP uses for it too.
const icaoCountries = "" +
	// A: western South Pacific.
	"AG:SB AN:NR AY:PG " +
	// B: Greenland, Iceland, Kosovo.
	"BG:GL BI:IS BK:XK " +
	// C: Canada.
	"C:CA " +
	// D: West Africa.
	"DA:DZ DB:BJ DF:BF DG:GH DI:CI DN:NG DR:NE DT:TN DX:TG " +
	// E: northern Europe.
	"EB:BE ED:DE EE:EE EF:FI EG:GB EGJA:GG EGJB:GG EGJJ:JE EGNS:IM EGYP:FK EH:NL EI:IE " +
	"EK:DK EKFA:FO EKKV:FO EKMS:FO EKSO:FO EKSR:FO EKSY:FO EKTB:FO EKVG:FO EL:LU EN:NO " +
	"ENAS:SJ ENBJ:SJ ENHO:SJ ENJA:SJ ENSA:SJ ENSB:SJ EP:PL ES:SE ET:DE EV:LV EY:LT " +
	// F: southern and central Africa, Indian Ocean.
	"FA:ZA FB:BW FC:CG FD:SZ FE:CF FG:GQ FH:SH FI:MU FJ:IO FK:CM FL:ZM " +
	"FM:MG FMC:KM FMCZ:YT FME:RE FN:AO FO:GA FP:ST FQ:MZ FS:SC FT:TD FV:ZW " +
	"FW:MW FX:LS FY:NA FZ:CD " +
	// G: north-west Africa, the Canary Islands, Ceuta and Melilla.
	"GA:ML GB:GM GC:ES GE:ES GF:SL GG:GW GL:LR GM:MA GO:SN GQ:MR GS:EH GU:GN " +
	"GV:CV GMMA:EH GMMH:EH GMML:EH " +
	// H: north-east and East Africa.
	"HA:ET HB:BI HC:SO HD:DJ HE:EG HH:ER HJ:SS HK:KE HL:LY HR:RW HS:SD HT:TZ " +
	"HU:UG HSAK:SS HSAW:SS HSBR:SS HSBT:SS HSKJ:SS HSKP:SS HSMD:SS HSMK:SS HSNM:SS " +
	"HSPA:SS HSPI:SS HSRJ:SS HSRN:SS HSSJ:SS HSSM:SS HSTO:SS HSTR:SS HSTU:SS HSWW:SS " +
	"HSYA:SS HSYE:SS HSYL:SS " +
	// K: the contiguous USA.
	"K:US " +
	// L: southern Europe, Israel, Turkey.
	"LA:AL LB:BG LC:CY LD:HR LE:ES LF:FR LFVM:PM LFVP:PM LG:GR LH:HU LI:IT " +
	"LJ:SI LK:CZ LL:IL LM:MT LN:MC LO:AT LP:PT LQ:BA LR:RO LS:CH LT:TR LU:MD " +
	"LV:PS LW:MK LX:GI LY:RS LYBR:ME LYNK:ME LYPG:ME LYPO:ME LYPT:XK LYTV:ME LZ:SK " +
	// M: Central America, Mexico, northern Caribbean.
	"MB:TC MD:DO MG:GT MH:HN MK:JM MM:MX MN:NI MP:PA MR:CR MS:SV MT:HT MU:CU " +
	"MW:KY MY:BS MZ:BZ " +
	// N: South Pacific.
	"NC:CK NF:FJ NFT:TO NG:KI NGF:TV NI:NU NL:WF NS:WS NST:AS NT:PF NV:VU " +
	"NW:NC NZ:NZ NSAS:AS NSFQ:AS " +
	// O: Middle East, Pakistan, Afghanistan.
	"OA:AF OB:BH OE:SA OI:IR OJ:JO OK:KW OL:LB OM:AE OO:OM OP:PK OR:IQ OS:SY " +
	"OT:QA OY:YE " +
	// P: northern Pacific: Alaska, Hawaii and the USA's islands.
	"PA:US PB:UM PC:KI PF:US PG:GU PGRO:MP PGSN:MP PGWT:MP PH:US PJ:UM PK:MH " +
	"PL:KI PM:UM PO:US PP:US PT:FM PTR:PW PW:UM " +
	// R: western Pacific.
	"RC:TW RJ:JP RK:KR RO:JP RP:PH " +
	// S: South America.
	"SA:AR SB:BR SC:CL SD:BR SE:EC SF:FK SG:PY SI:BR SJ:BR SK:CO SL:BO SM:SR " +
	"SN:BR SO:GF SP:PE SS:BR SU:UY SV:VE SW:BR SY:GY " +
	// T: southern Caribbean.
	"TA:AG TB:BB TD:DM TF:GP TFFF:MQ TFFG:MF TFFJ:BL TG:GD TI:VI TJ:PR TK:KN " +
	"TL:LC TNCA:AW TNCB:BQ TNCC:CW TNCE:BQ TNCM:SX TNCS:BQ TQ:AI TR:MS TT:TT " +
	"TU:VG TV:VC TX:BM " +
	// U: Russia and its neighbours of the former USSR.
	"U:RU UA:KZ UAF:KG UB:AZ UC:KG UD:AM UG:GE UK:UA UM:BY UMK:RU UT:UZ UTA:TM " +
	"UTD:TJ UTOD:TJ UZ:UZ " +
	// V: South Asia, mainland South-East Asia, Hong Kong, Macau.
	"VA:IN VC:LK VD:KH VE:IN VG:BD VH:HK VI:IN VL:LA VM:MO VN:NP VO:IN VQ:BT " +
	"VR:MV VT:TH VV:VN VY:MM " +
	// W: maritime South-East Asia.
	"WA:ID WB:MY WBAK:BN WBS:BN WI:ID WM:MY WP:TL WR:ID WS:SG " +
	// Y: Australia.
	"Y:AU YPCC:CC YPXM:CX YSNF:NF " +
	// Z: China, North Korea, Mongolia.
	"Z:CN ZK:KP ZM:MN"

// alsoAsk are the countries whose items openAIP may also list those of
// another under, by the other's ISO code: a territory's or dependency's
// sovereign, and for Kosovo and Western Sahara the country whose codes
// their airports had. Which it does isn't known, so both are asked for.
const alsoAsk = "" +
	"AI:GB BM:GB FK:GB GG:GB GI:GB IM:GB IO:GB JE:GB KY:GB MS:GB SH:GB TC:GB VG:GB " +
	"FO:DK GL:DK SJ:NO " +
	"AS:US GU:US MP:US PR:US UM:US VI:US " +
	"AW:NL BQ:NL CW:NL SX:NL " +
	"BL:FR GF:FR GP:FR MF:FR MQ:FR NC:FR PF:FR PM:FR RE:FR WF:FR YT:FR " +
	"CC:AU CX:AU NF:AU CK:NZ NU:NZ HK:CN MO:CN XK:RS EH:MA"

// countryTable is icaoCountries by prefix, and alsoAsk by country, by the
// country's code with a "+" before it.
func countryTable() map[string]string {
	table := map[string]string{}

	for entry := range strings.FieldsSeq(icaoCountries) {
		prefix, country, _ := strings.Cut(entry, ":")
		table[prefix] = country
	}

	for entry := range strings.FieldsSeq(alsoAsk) {
		country, also, _ := strings.Cut(entry, ":")
		table["+"+country] = also
	}

	return table
}

// icaoLen is the length of an ICAO location indicator.
const icaoLen = 4

// countryOf is the country of an airport's ICAO code by table, "" for
// none: the sim's own codes, e.g. of a strip, aren't four letters.
func countryOf(table map[string]string, icao string) string {
	if len(icao) != icaoLen || strings.IndexFunc(icao, func(r rune) bool {
		return r < 'A' || r > 'Z'
	}) >= 0 {
		return ""
	}

	for n := icaoLen; n > 0; n-- {
		if country, ok := table[icao[:n]]; ok {
			return country
		}
	}

	return ""
}

const (
	// nearM is how far the airports may be whose countries a point is
	// looked up in: near a border, it may be beyond it.
	nearM = 30000
	// farM is how far the nearest airport may be from a point to tell its
	// country, without any nearer: over open sea, none is.
	farM  = 300000
	farKm = farM / 1000
	// degFar is a latitude difference beyond farM.
	degFar = 3.0
)

// countriesOf are the countries of each point, by the sim's airports near
// it: those of all within nearM, and that of the nearest within farM,
// each with the one to also ask, see alsoAsk. nil for a point without.
func countriesOf(
	table map[string]string,
	airports []position.Airport,
	points []route.Point,
) [][]string {
	out := make([][]string, len(points))

	for i, p := range points {
		found := nearCountries(table, airports, p)

		nearest := nearCountry{country: "", m: farM + 1}
		for _, f := range found {
			if f.m < nearest.m {
				nearest = f
			}
		}

		for _, f := range found {
			if f.m <= nearM || f == nearest {
				out[i] = addCountry(table, out[i], f.country)
			}
		}

		slices.Sort(out[i])
	}

	return out
}

// addCountry adds country, and the one to also ask by table, to countries,
// unless there.
func addCountry(table map[string]string, countries []string, country string) []string {
	for _, c := range []string{country, table["+"+country]} {
		if c != "" && !slices.Contains(countries, c) {
			countries = append(countries, c)
		}
	}

	return countries
}

// nearCountry is the country of an airport near a point, and how far it
// is, in metres.
type nearCountry struct {
	country string
	m       float64
}

// nearCountries are the countries of the airports within farM of p, one
// for each airport.
func nearCountries(
	table map[string]string,
	airports []position.Airport,
	p route.Point,
) []nearCountry {
	var found []nearCountry

	for _, a := range airports {
		// Far ones go without the trigonometry.
		if a.Lat-p.Lat > degFar || p.Lat-a.Lat > degFar {
			continue
		}

		country := countryOf(table, a.Ident)
		if country == "" {
			continue
		}

		if m := position.DistanceM(p.Lat, p.Lon, a.Lat, a.Lon); m <= farM {
			found = append(found, nearCountry{country: country, m: m})
		}
	}

	return found
}
