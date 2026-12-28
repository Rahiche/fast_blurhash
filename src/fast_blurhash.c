#include "fast_blurhash.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#define FBH_PI 3.14159265358979323846f
#define FBH_MAX_COMPONENTS 9
#define FBH_MAX_FACTORS (FBH_MAX_COMPONENTS * FBH_MAX_COMPONENTS)
#define FBH_STACK_COS_CAP 2048
#define FBH_BMP_HEADER_SIZE 54

static const char BASE83_ENCODE[84] =
    "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";

static const int8_t BASE83_DECODE[256] = {
     -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,
     -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,
     -1,  -1,  -1,  62,  63,  64,  -1,  -1,  -1,  -1,  65,  66,  67,  68,  69,  -1,
      0,   1,   2,   3,   4,   5,   6,   7,   8,   9,  70,  71,  -1,  72,  -1,  73,
     74,  10,  11,  12,  13,  14,  15,  16,  17,  18,  19,  20,  21,  22,  23,  24,
     25,  26,  27,  28,  29,  30,  31,  32,  33,  34,  35,  75,  -1,  76,  77,  78,
     -1,  36,  37,  38,  39,  40,  41,  42,  43,  44,  45,  46,  47,  48,  49,  50,
     51,  52,  53,  54,  55,  56,  57,  58,  59,  60,  61,  79,  80,  81,  82,  -1,
     -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,
     -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,
     -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,
     -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,
     -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,
     -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,
     -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,
     -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,  -1,
};

static const float SRGB_TO_LINEAR[256] = {
    0.00000000f, 0.00030353f, 0.00060705f, 0.00091058f, 0.00121411f, 0.00151763f, 0.00182116f, 0.00212469f,
    0.00242822f, 0.00273174f, 0.00303527f, 0.00334654f, 0.00367651f, 0.00402472f, 0.00439144f, 0.00477695f,
    0.00518152f, 0.00560539f, 0.00604883f, 0.00651209f, 0.00699541f, 0.00749903f, 0.00802319f, 0.00856813f,
    0.00913406f, 0.00972122f, 0.01032982f, 0.01096009f, 0.01161225f, 0.01228649f, 0.01298303f, 0.01370208f,
    0.01444384f, 0.01520851f, 0.01599629f, 0.01680738f, 0.01764195f, 0.01850022f, 0.01938236f, 0.02028856f,
    0.02121901f, 0.02217388f, 0.02315337f, 0.02415763f, 0.02518686f, 0.02624122f, 0.02732089f, 0.02842604f,
    0.02955683f, 0.03071344f, 0.03189603f, 0.03310477f, 0.03433981f, 0.03560131f, 0.03688945f, 0.03820437f,
    0.03954624f, 0.04091520f, 0.04231141f, 0.04373503f, 0.04518620f, 0.04666509f, 0.04817182f, 0.04970657f,
    0.05126946f, 0.05286065f, 0.05448028f, 0.05612849f, 0.05780543f, 0.05951124f, 0.06124605f, 0.06301002f,
    0.06480327f, 0.06662594f, 0.06847817f, 0.07036010f, 0.07227185f, 0.07421357f, 0.07618538f, 0.07818742f,
    0.08021982f, 0.08228271f, 0.08437621f, 0.08650046f, 0.08865559f, 0.09084171f, 0.09305896f, 0.09530747f,
    0.09758735f, 0.09989873f, 0.10224173f, 0.10461648f, 0.10702310f, 0.10946171f, 0.11193243f, 0.11443537f,
    0.11697067f, 0.11953843f, 0.12213877f, 0.12477182f, 0.12743768f, 0.13013648f, 0.13286832f, 0.13563333f,
    0.13843162f, 0.14126329f, 0.14412847f, 0.14702727f, 0.14995979f, 0.15292615f, 0.15592646f, 0.15896084f,
    0.16202938f, 0.16513219f, 0.16826940f, 0.17144110f, 0.17464740f, 0.17788842f, 0.18116424f, 0.18447499f,
    0.18782077f, 0.19120168f, 0.19461783f, 0.19806932f, 0.20155625f, 0.20507874f, 0.20863687f, 0.21223076f,
    0.21586050f, 0.21952620f, 0.22322796f, 0.22696587f, 0.23074005f, 0.23455058f, 0.23839757f, 0.24228112f,
    0.24620133f, 0.25015828f, 0.25415209f, 0.25818285f, 0.26225066f, 0.26635560f, 0.27049779f, 0.27467731f,
    0.27889426f, 0.28314874f, 0.28744084f, 0.29177065f, 0.29613827f, 0.30054379f, 0.30498731f, 0.30946892f,
    0.31398871f, 0.31854678f, 0.32314321f, 0.32777810f, 0.33245154f, 0.33716362f, 0.34191442f, 0.34670406f,
    0.35153260f, 0.35640014f, 0.36130678f, 0.36625260f, 0.37123768f, 0.37626212f, 0.38132601f, 0.38642943f,
    0.39157248f, 0.39675523f, 0.40197778f, 0.40724021f, 0.41254261f, 0.41788507f, 0.42326767f, 0.42869050f,
    0.43415364f, 0.43965717f, 0.44520119f, 0.45078578f, 0.45641102f, 0.46207700f, 0.46778380f, 0.47353150f,
    0.47932018f, 0.48514994f, 0.49102085f, 0.49693300f, 0.50288646f, 0.50888132f, 0.51491767f, 0.52099557f,
    0.52711513f, 0.53327640f, 0.53947949f, 0.54572446f, 0.55201140f, 0.55834039f, 0.56471151f, 0.57112483f,
    0.57758044f, 0.58407842f, 0.59061884f, 0.59720179f, 0.60382734f, 0.61049557f, 0.61720656f, 0.62396039f,
    0.63075714f, 0.63759687f, 0.64447968f, 0.65140564f, 0.65837482f, 0.66538730f, 0.67244316f, 0.67954247f,
    0.68668531f, 0.69387176f, 0.70110189f, 0.70837578f, 0.71569350f, 0.72305513f, 0.73046074f, 0.73791041f,
    0.74540421f, 0.75294222f, 0.76052450f, 0.76815115f, 0.77582222f, 0.78353779f, 0.79129794f, 0.79910274f,
    0.80695226f, 0.81484657f, 0.82278575f, 0.83076988f, 0.83879901f, 0.84687323f, 0.85499261f, 0.86315721f,
    0.87136712f, 0.87962240f, 0.88792312f, 0.89626935f, 0.90466117f, 0.91309865f, 0.92158186f, 0.93011086f,
    0.93868573f, 0.94730654f, 0.95597335f, 0.96468625f, 0.97344529f, 0.98225055f, 0.99110210f, 1.00000000f,
};

static const float LINEAR_SQRT_TO_SRGB[257] = {
    0.00000000f, 0.05027161f, 0.20108643f, 0.45244446f, 0.80434570f, 1.25679016f, 1.80977783f, 2.46330872f,
    3.21738281f, 4.07200012f, 5.02716064f, 6.08286438f, 7.23911133f, 8.49590149f, 9.85323486f, 11.26809944f,
    12.66566050f, 14.04872901f, 15.41829588f, 16.77523309f, 18.12031348f, 19.45422643f, 20.77759035f, 22.09096296f,
    23.39484955f, 24.68970992f, 25.97596412f, 27.25399727f, 28.52416369f, 29.78679033f, 31.04217974f, 32.29061272f,
    33.53235045f, 34.76763648f, 35.99669838f, 37.21974927f, 38.43698911f, 39.64860582f, 40.85477635f, 42.05566758f,
    43.25143715f, 44.44223415f, 45.62819981f, 46.80946811f, 47.98616627f, 49.15841525f, 50.32633022f, 51.49002090f,
    52.64959200f, 53.80514347f, 54.95677088f, 56.10456564f, 57.24861531f, 58.38900377f, 59.52581151f, 60.65911578f,
    61.78899079f, 62.91550787f, 64.03873568f, 65.15874028f, 66.27558533f, 67.38933218f, 68.50004001f, 69.60776594f,
    70.71256511f, 71.81449082f, 72.91359458f, 74.00992621f, 75.10353393f, 76.19446441f, 77.28276288f, 78.36847315f,
    79.45163770f, 80.53229773f, 81.61049324f, 82.68626303f, 83.75964480f, 84.83067517f, 85.89938973f, 86.96582308f,
    88.03000887f, 89.09197986f, 90.15176791f, 91.20940405f, 92.26491849f, 93.31834069f, 94.36969932f, 95.41902236f,
    96.46633708f, 97.51167008f, 98.55504731f, 99.59649411f, 100.63603520f, 101.67369473f, 102.70949628f, 103.74346290f,
    104.77561709f, 105.80598086f, 106.83457574f, 107.86142276f, 108.88654250f, 109.90995511f, 110.93168027f, 111.95173729f,
    112.97014503f, 113.98692199f, 115.00208628f, 116.01565562f, 117.02764739f, 118.03807863f, 119.04696603f, 120.05432594f,
    121.06017442f, 122.06452718f, 123.06739968f, 124.06880703f, 125.06876410f, 126.06728547f, 127.06438543f, 128.06007804f,
    129.05437707f, 130.04729608f, 131.03884835f, 132.02904696f, 133.01790472f, 134.00543425f, 134.99164794f, 135.97655795f,
    136.96017627f, 137.94251466f, 138.92358468f, 139.90339771f, 140.88196494f, 141.85929737f, 142.83540583f, 143.81030096f,
    144.78399326f, 145.75649302f, 146.72781040f, 147.69795538f, 148.66693781f, 149.63476737f, 150.60145358f, 151.56700585f,
    152.53143340f, 153.49474536f, 154.45695068f, 155.41805822f, 156.37807667f, 157.33701462f, 158.29488053f, 159.25168272f,
    160.20742941f, 161.16212871f, 162.11578858f, 163.06841690f, 164.02002144f, 164.97060983f, 165.92018964f, 166.86876831f,
    167.81635317f, 168.76295147f, 169.70857035f, 170.65321687f, 171.59689798f, 172.53962055f, 173.48139134f, 174.42221705f,
    175.36210428f, 176.30105953f, 177.23908924f, 178.17619976f, 179.11239736f, 180.04768822f, 180.98207846f, 181.91557411f,
    182.84818114f, 183.77990543f, 184.71075280f, 185.64072899f, 186.56983968f, 187.49809047f, 188.42548691f, 189.35203448f,
    190.27773857f, 191.20260453f, 192.12663765f, 193.04984316f, 193.97222620f, 194.89379189f, 195.81454526f, 196.73449131f,
    197.65363495f, 198.57198107f, 199.48953449f, 200.40629996f, 201.32228220f, 202.23748588f, 203.15191559f, 204.06557590f,
    204.97847132f, 205.89060631f, 206.80198527f, 207.71261259f, 208.62249256f, 209.53162946f, 210.44002753f, 211.34769094f,
    212.25462384f, 213.16083031f, 214.06631442f, 214.97108017f, 215.87513154f, 216.77847245f, 217.68110679f, 218.58303842f,
    219.48427114f, 220.38480874f, 221.28465494f, 222.18381344f, 223.08228791f, 223.98008198f, 224.87719922f, 225.77364321f,
    226.66941746f, 227.56452545f, 228.45897064f, 229.35275646f, 230.24588628f, 231.13836346f, 232.03019134f, 232.92137319f,
    233.81191228f, 234.70181185f, 235.59107509f, 236.47970517f, 237.36770525f, 238.25507842f, 239.14182778f, 240.02795638f,
    240.91346725f, 241.79836340f, 242.68264779f, 243.56632338f, 244.44939309f, 245.33185981f, 246.21372642f, 247.09499576f,
    247.97567065f, 248.85575388f, 249.73524824f, 250.61415645f, 251.49248125f, 252.37022534f, 253.24739140f, 254.12398208f,
    255.00000000f,
};

static inline int32_t decode83(const uint8_t *str, size_t start, size_t end) {
    int32_t value = 0;
    for (size_t i = start; i < end; i++) {
        int8_t digit = BASE83_DECODE[str[i]];
        if (digit < 0) {
            return -1;
        }
        value = value * 83 + digit;
    }
    return value;
}

static inline void encode83(int32_t value, size_t length, uint8_t *out) {
    int32_t v = value;
    for (size_t i = length; i > 0; i--) {
        out[i - 1] = (uint8_t)BASE83_ENCODE[v % 83];
        v /= 83;
    }
}

static inline uint8_t linear_to_srgb(float value) {
    if (value <= 0.0f) return 0;
    if (value >= 1.0f) return 255;
    float f = sqrtf(value) * 256.0f;
    int idx = (int)f;
    if (idx >= 256) return 255;
    float t = f - (float)idx;
    float s = LINEAR_SQRT_TO_SRGB[idx] +
              t * (LINEAR_SQRT_TO_SRGB[idx + 1] - LINEAR_SQRT_TO_SRGB[idx]);
    int rounded = (int)(s + 0.5f);
    if (rounded < 0) return 0;
    if (rounded > 255) return 255;
    return (uint8_t)rounded;
}

static inline float sign_pow_half(float val) {
    float root = sqrtf(fabsf(val));
    return val < 0.0f ? -root : root;
}

static inline int clamp_int(int v, int lo, int hi) {
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

static void fill_cos_table(float *table, uint32_t dim, int num_comp) {
    const float pi_over_dim = FBH_PI / (float)dim;
    for (uint32_t p = 0; p < dim; p++) {
        float *row = table + (size_t)p * (size_t)num_comp;
        row[0] = 1.0f;
        if (num_comp > 1) {
            float c1 = cosf(pi_over_dim * (float)p);
            row[1] = c1;
            float two_c1 = 2.0f * c1;
            for (int k = 2; k < num_comp; k++) {
                row[k] = two_c1 * row[k - 1] - row[k - 2];
            }
        }
    }
}

static int32_t parse_blurhash(
    const uint8_t *blurhash,
    size_t blurhash_len,
    float punch,
    int *out_num_x,
    int *out_num_y,
    float colors[FBH_MAX_FACTORS][3]) {
    if (blurhash == NULL || blurhash_len < 6) {
        return FBH_ERR_INVALID_HASH;
    }

    int32_t size_flag = decode83(blurhash, 0, 1);
    if (size_flag < 0) {
        return FBH_ERR_INVALID_HASH;
    }

    int num_y = (size_flag / 9) + 1;
    int num_x = (size_flag % 9) + 1;
    if (num_x < 1 || num_x > FBH_MAX_COMPONENTS ||
        num_y < 1 || num_y > FBH_MAX_COMPONENTS) {
        return FBH_ERR_INVALID_HASH;
    }

    size_t expected_len = 4u + 2u * (size_t)num_x * (size_t)num_y;
    if (blurhash_len != expected_len) {
        return FBH_ERR_INVALID_HASH;
    }

    int32_t quantised_max_value = decode83(blurhash, 1, 2);
    if (quantised_max_value < 0) {
        return FBH_ERR_INVALID_HASH;
    }
    float max_value = ((float)(quantised_max_value + 1) / 166.0f) * punch;

    int32_t dc_value = decode83(blurhash, 2, 6);
    if (dc_value < 0) {
        return FBH_ERR_INVALID_HASH;
    }
    colors[0][0] = SRGB_TO_LINEAR[(dc_value >> 16) & 255];
    colors[0][1] = SRGB_TO_LINEAR[(dc_value >> 8) & 255];
    colors[0][2] = SRGB_TO_LINEAR[dc_value & 255];

    int total = num_x * num_y;
    for (int i = 1; i < total; i++) {
        int32_t ac_value = decode83(blurhash, 4u + (size_t)i * 2u, 6u + (size_t)i * 2u);
        if (ac_value < 0) {
            return FBH_ERR_INVALID_HASH;
        }
        int qr = ac_value / (19 * 19);
        int qg = (ac_value / 19) % 19;
        int qb = ac_value % 19;

        float nr = ((float)qr - 9.0f) / 9.0f;
        float ng = ((float)qg - 9.0f) / 9.0f;
        float nb = ((float)qb - 9.0f) / 9.0f;

        colors[i][0] = nr * fabsf(nr) * max_value;
        colors[i][1] = ng * fabsf(ng) * max_value;
        colors[i][2] = nb * fabsf(nb) * max_value;
    }

    *out_num_x = num_x;
    *out_num_y = num_y;
    return FBH_OK;
}

static inline void write_u16_le(uint8_t *dst, uint16_t v) {
    dst[0] = (uint8_t)(v & 0xFFu);
    dst[1] = (uint8_t)((v >> 8) & 0xFFu);
}

static inline void write_u32_le(uint8_t *dst, uint32_t v) {
    dst[0] = (uint8_t)(v & 0xFFu);
    dst[1] = (uint8_t)((v >> 8) & 0xFFu);
    dst[2] = (uint8_t)((v >> 16) & 0xFFu);
    dst[3] = (uint8_t)((v >> 24) & 0xFFu);
}

FBH_EXPORT int32_t fbh_decode_rgba(
    const uint8_t *blurhash,
    size_t blurhash_len,
    uint32_t width,
    uint32_t height,
    float punch,
    uint8_t *out_rgba,
    size_t out_len) {
    if (blurhash == NULL || out_rgba == NULL ||
        width == 0 || height == 0 ||
        !isfinite(punch) || punch <= 0.0f) {
        return FBH_ERR_INVALID_ARGS;
    }

    if ((size_t)width > SIZE_MAX / 4u ||
        (size_t)height > SIZE_MAX / ((size_t)width * 4u)) {
        return FBH_ERR_INVALID_ARGS;
    }
    size_t required = (size_t)width * (size_t)height * 4u;
    if (out_len < required) {
        return FBH_ERR_BUFFER_TOO_SMALL;
    }

    int num_x = 0;
    int num_y = 0;
    float colors[FBH_MAX_FACTORS][3];
    int32_t status = parse_blurhash(blurhash, blurhash_len, punch, &num_x, &num_y, colors);
    if (status != FBH_OK) {
        return status;
    }

    float cos_x_stack[FBH_STACK_COS_CAP];
    size_t cos_x_len = (size_t)width * (size_t)num_x;
    float *cos_x = cos_x_stack;
    if (cos_x_len > FBH_STACK_COS_CAP) {
        cos_x = (float *)malloc(cos_x_len * sizeof(float));
        if (cos_x == NULL) {
            return FBH_ERR_ALLOC;
        }
    }
    fill_cos_table(cos_x, width, num_x);

    const float pi_over_height = FBH_PI / (float)height;
    const size_t row_bytes = (size_t)width * 4u;

    for (uint32_t y = 0; y < height; y++) {
        float cos_y[FBH_MAX_COMPONENTS];
        cos_y[0] = 1.0f;
        if (num_y > 1) {
            float c1 = cosf(pi_over_height * (float)y);
            cos_y[1] = c1;
            float two_c1 = 2.0f * c1;
            for (int j = 2; j < num_y; j++) {
                cos_y[j] = two_c1 * cos_y[j - 1] - cos_y[j - 2];
            }
        }

        /* Separable collapse along Y */
        float row_r[FBH_MAX_COMPONENTS];
        float row_g[FBH_MAX_COMPONENTS];
        float row_b[FBH_MAX_COMPONENTS];
        for (int i = 0; i < num_x; i++) {
            float rr = colors[i][0];
            float rg = colors[i][1];
            float rb = colors[i][2];
            for (int j = 1; j < num_y; j++) {
                float cy = cos_y[j];
                int idx = j * num_x + i;
                rr += colors[idx][0] * cy;
                rg += colors[idx][1] * cy;
                rb += colors[idx][2] * cy;
            }
            row_r[i] = rr;
            row_g[i] = rg;
            row_b[i] = rb;
        }

        uint8_t *dst = out_rgba + (size_t)y * row_bytes;
        const float *cx = cos_x;
        for (uint32_t x = 0; x < width; x++) {
            float r = row_r[0];
            float g = row_g[0];
            float b = row_b[0];
            for (int i = 1; i < num_x; i++) {
                float c = cx[i];
                r += row_r[i] * c;
                g += row_g[i] * c;
                b += row_b[i] * c;
            }
            dst[0] = linear_to_srgb(r);
            dst[1] = linear_to_srgb(g);
            dst[2] = linear_to_srgb(b);
            dst[3] = 255;
            dst += 4;
            cx += num_x;
        }
    }

    if (cos_x != cos_x_stack) {
        free(cos_x);
    }
    return FBH_OK;
}

FBH_EXPORT int32_t fbh_decode_bmp(
    const uint8_t *blurhash,
    size_t blurhash_len,
    uint32_t width,
    uint32_t height,
    float punch,
    uint8_t *out_bmp,
    size_t out_len) {
    if (blurhash == NULL || out_bmp == NULL ||
        width == 0 || height == 0 ||
        !isfinite(punch) || punch <= 0.0f) {
        return FBH_ERR_INVALID_ARGS;
    }

    if ((size_t)width > (SIZE_MAX - 3u) / 3u) {
        return FBH_ERR_INVALID_ARGS;
    }
    size_t row_unpadded = (size_t)width * 3u;
    size_t stride = (row_unpadded + 3u) & ~(size_t)3u;
    size_t pad = stride - row_unpadded;

    if ((size_t)height > (SIZE_MAX - FBH_BMP_HEADER_SIZE) / stride) {
        return FBH_ERR_INVALID_ARGS;
    }
    size_t pixel_data_size = stride * (size_t)height;
    size_t file_size = FBH_BMP_HEADER_SIZE + pixel_data_size;
    if (file_size > 0xFFFFFFFFu || width > 0x7FFFFFFFu || height > 0x7FFFFFFFu) {
        return FBH_ERR_INVALID_ARGS;
    }
    if (out_len < file_size) {
        return FBH_ERR_BUFFER_TOO_SMALL;
    }

    int num_x = 0;
    int num_y = 0;
    float colors[FBH_MAX_FACTORS][3];
    int32_t status = parse_blurhash(blurhash, blurhash_len, punch, &num_x, &num_y, colors);
    if (status != FBH_OK) {
        return status;
    }

    float cos_x_stack[FBH_STACK_COS_CAP];
    size_t cos_x_len = (size_t)width * (size_t)num_x;
    float *cos_x = cos_x_stack;
    if (cos_x_len > FBH_STACK_COS_CAP) {
        cos_x = (float *)malloc(cos_x_len * sizeof(float));
        if (cos_x == NULL) {
            return FBH_ERR_ALLOC;
        }
    }
    fill_cos_table(cos_x, width, num_x);

    /* Write 54-byte 24-bit BI_RGB BMP header */
    memset(out_bmp, 0, FBH_BMP_HEADER_SIZE);
    out_bmp[0] = 'B';
    out_bmp[1] = 'M';
    write_u32_le(out_bmp + 2, (uint32_t)file_size);
    write_u32_le(out_bmp + 10, FBH_BMP_HEADER_SIZE);
    write_u32_le(out_bmp + 14, 40u);
    write_u32_le(out_bmp + 18, width);
    write_u32_le(out_bmp + 22, height);
    write_u16_le(out_bmp + 26, 1u);
    write_u16_le(out_bmp + 28, 24u);
    write_u32_le(out_bmp + 34, (uint32_t)pixel_data_size);
    write_u32_le(out_bmp + 38, 2835u);
    write_u32_le(out_bmp + 42, 2835u);

    const float pi_over_height = FBH_PI / (float)height;
    uint8_t *pixel_base = out_bmp + FBH_BMP_HEADER_SIZE;

    for (uint32_t y = 0; y < height; y++) {
        float cos_y[FBH_MAX_COMPONENTS];
        cos_y[0] = 1.0f;
        if (num_y > 1) {
            float c1 = cosf(pi_over_height * (float)y);
            cos_y[1] = c1;
            float two_c1 = 2.0f * c1;
            for (int j = 2; j < num_y; j++) {
                cos_y[j] = two_c1 * cos_y[j - 1] - cos_y[j - 2];
            }
        }

        float row_r[FBH_MAX_COMPONENTS];
        float row_g[FBH_MAX_COMPONENTS];
        float row_b[FBH_MAX_COMPONENTS];
        for (int i = 0; i < num_x; i++) {
            float rr = colors[i][0];
            float rg = colors[i][1];
            float rb = colors[i][2];
            for (int j = 1; j < num_y; j++) {
                float cy = cos_y[j];
                int idx = j * num_x + i;
                rr += colors[idx][0] * cy;
                rg += colors[idx][1] * cy;
                rb += colors[idx][2] * cy;
            }
            row_r[i] = rr;
            row_g[i] = rg;
            row_b[i] = rb;
        }

        /* Bottom-up scanline order, BGR pixel order */
        uint8_t *dst = pixel_base + (size_t)(height - 1u - y) * stride;
        const float *cx = cos_x;
        for (uint32_t x = 0; x < width; x++) {
            float r = row_r[0];
            float g = row_g[0];
            float b = row_b[0];
            for (int i = 1; i < num_x; i++) {
                float c = cx[i];
                r += row_r[i] * c;
                g += row_g[i] * c;
                b += row_b[i] * c;
            }
            dst[0] = linear_to_srgb(b);
            dst[1] = linear_to_srgb(g);
            dst[2] = linear_to_srgb(r);
            dst += 3;
            cx += num_x;
        }
        for (size_t p = 0; p < pad; p++) {
            dst[p] = 0;
        }
    }

    if (cos_x != cos_x_stack) {
        free(cos_x);
    }
    return FBH_OK;
}

FBH_EXPORT int32_t fbh_encode_rgba(
    const uint8_t *rgba,
    size_t rgba_len,
    uint32_t width,
    uint32_t height,
    uint32_t comp_x,
    uint32_t comp_y,
    uint8_t *out_hash,
    size_t out_len) {
    if (rgba == NULL || out_hash == NULL ||
        width == 0 || height == 0 ||
        comp_x < 1 || comp_x > FBH_MAX_COMPONENTS ||
        comp_y < 1 || comp_y > FBH_MAX_COMPONENTS) {
        return FBH_ERR_INVALID_ARGS;
    }

    if ((size_t)width > SIZE_MAX / 4u ||
        (size_t)height > SIZE_MAX / ((size_t)width * 4u)) {
        return FBH_ERR_INVALID_ARGS;
    }
    size_t required_rgba = (size_t)width * (size_t)height * 4u;
    if (rgba_len < required_rgba) {
        return FBH_ERR_INVALID_ARGS;
    }

    size_t hash_len = 4u + 2u * (size_t)comp_x * (size_t)comp_y;
    if (out_len < hash_len) {
        return FBH_ERR_BUFFER_TOO_SMALL;
    }

    int nx = (int)comp_x;
    int ny = (int)comp_y;

    float cos_x_stack[FBH_STACK_COS_CAP];
    size_t cos_x_len = (size_t)width * (size_t)nx;
    float *cos_x = cos_x_stack;
    if (cos_x_len > FBH_STACK_COS_CAP) {
        cos_x = (float *)malloc(cos_x_len * sizeof(float));
        if (cos_x == NULL) {
            return FBH_ERR_ALLOC;
        }
    }
    fill_cos_table(cos_x, width, nx);

    double factors[FBH_MAX_FACTORS][3];
    memset(factors, 0, sizeof(factors));

    const float pi_over_height = FBH_PI / (float)height;
    const size_t row_bytes = (size_t)width * 4u;

    /* Separable 2D forward DCT */
    for (uint32_t y = 0; y < height; y++) {
        double row_r[FBH_MAX_COMPONENTS] = {0};
        double row_g[FBH_MAX_COMPONENTS] = {0};
        double row_b[FBH_MAX_COMPONENTS] = {0};

        const uint8_t *src = rgba + (size_t)y * row_bytes;
        const float *cx = cos_x;
        for (uint32_t x = 0; x < width; x++) {
            double lr = SRGB_TO_LINEAR[src[0]];
            double lg = SRGB_TO_LINEAR[src[1]];
            double lb = SRGB_TO_LINEAR[src[2]];
            row_r[0] += lr;
            row_g[0] += lg;
            row_b[0] += lb;
            for (int i = 1; i < nx; i++) {
                double c = cx[i];
                row_r[i] += lr * c;
                row_g[i] += lg * c;
                row_b[i] += lb * c;
            }
            src += 4;
            cx += nx;
        }

        float cos_y[FBH_MAX_COMPONENTS];
        cos_y[0] = 1.0f;
        if (ny > 1) {
            float c1 = cosf(pi_over_height * (float)y);
            cos_y[1] = c1;
            float two_c1 = 2.0f * c1;
            for (int j = 2; j < ny; j++) {
                cos_y[j] = two_c1 * cos_y[j - 1] - cos_y[j - 2];
            }
        }

        for (int j = 0; j < ny; j++) {
            double cy = cos_y[j];
            for (int i = 0; i < nx; i++) {
                int idx = j * nx + i;
                factors[idx][0] += row_r[i] * cy;
                factors[idx][1] += row_g[i] * cy;
                factors[idx][2] += row_b[i] * cy;
            }
        }
    }

    if (cos_x != cos_x_stack) {
        free(cos_x);
    }

    const double inv_pixels = 1.0 / ((double)width * (double)height);
    float norm_factors[FBH_MAX_FACTORS][3];
    int total = nx * ny;
    for (int i = 0; i < total; i++) {
        double scale = (i == 0 ? 1.0 : 2.0) * inv_pixels;
        norm_factors[i][0] = (float)(factors[i][0] * scale);
        norm_factors[i][1] = (float)(factors[i][1] * scale);
        norm_factors[i][2] = (float)(factors[i][2] * scale);
    }

    /* 1. Size flag */
    int32_t size_flag = (nx - 1) + (ny - 1) * 9;
    encode83(size_flag, 1, out_hash);

    /* 2. Maximum AC component value */
    int32_t quantised_max = 0;
    float max_value = 1.0f;
    if (total > 1) {
        float actual_max = 0.0f;
        for (int i = 1; i < total; i++) {
            float ar = fabsf(norm_factors[i][0]);
            float ag = fabsf(norm_factors[i][1]);
            float ab = fabsf(norm_factors[i][2]);
            if (ar > actual_max) actual_max = ar;
            if (ag > actual_max) actual_max = ag;
            if (ab > actual_max) actual_max = ab;
        }
        quantised_max = clamp_int((int)floorf(actual_max * 166.0f - 0.5f), 0, 82);
        max_value = (float)(quantised_max + 1) / 166.0f;
    }
    encode83(quantised_max, 1, out_hash + 1);

    /* 3. DC component */
    int32_t dc = ((int32_t)linear_to_srgb(norm_factors[0][0]) << 16) |
                 ((int32_t)linear_to_srgb(norm_factors[0][1]) << 8) |
                 (int32_t)linear_to_srgb(norm_factors[0][2]);
    encode83(dc, 4, out_hash + 2);

    /* 4. AC components */
    for (int i = 1; i < total; i++) {
        int qr = clamp_int((int)floorf(sign_pow_half(norm_factors[i][0] / max_value) * 9.0f + 9.5f), 0, 18);
        int qg = clamp_int((int)floorf(sign_pow_half(norm_factors[i][1] / max_value) * 9.0f + 9.5f), 0, 18);
        int qb = clamp_int((int)floorf(sign_pow_half(norm_factors[i][2] / max_value) * 9.0f + 9.5f), 0, 18);
        int32_t ac = qr * 19 * 19 + qg * 19 + qb;
        encode83(ac, 2, out_hash + 4 + (size_t)i * 2u);
    }

    if (out_len > hash_len) {
        out_hash[hash_len] = '\0';
    }
    return (int32_t)hash_len;
}
