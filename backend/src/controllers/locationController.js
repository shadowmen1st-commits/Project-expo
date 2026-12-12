const NOMINATIM_URL = process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org';

const cleanText = (value) => String(value || '').replace(/[<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();

export const searchLocations = async (req, res) => {
    const query = cleanText(req.query.q);
    if (query.length < 2) {
        return res.status(400).json({
            success: false,
            errorCode: 'INVALID_LOCATION_QUERY',
            message: 'Enter at least 2 characters to search locations.',
        });
    }

    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 10) : 8;
    const url = new URL('/search', NOMINATIM_URL);
    url.searchParams.set('q', query);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('countrycodes', 'in');
    url.searchParams.set('limit', String(limit));

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    try {
        const response = await fetch(url, {
            method: 'GET',
            headers: {
                Accept: 'application/json',
                'User-Agent': 'HyperLocal-Marketplace/1.0',
            },
            signal: controller.signal,
        });

        if (!response.ok) {
            return res.status(502).json({
                success: false,
                errorCode: 'LOCATION_PROVIDER_ERROR',
                message: 'Location search is temporarily unavailable.',
            });
        }

        const payload = await response.json();
        if (!Array.isArray(payload)) {
            return res.status(502).json({
                success: false,
                errorCode: 'LOCATION_PROVIDER_ERROR',
                message: 'The location provider returned an invalid response.',
            });
        }

        const results = payload
            .map((item) => {
                const latitude = Number(item.lat);
                const longitude = Number(item.lon);
                if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;

                const address = item.address || {};
                const house = address.house_number ? cleanText(address.house_number) : '';
                const street = cleanText(
                    address.road ||
                    address.pedestrian ||
                    address.neighbourhood ||
                    address.suburb ||
                    address.village ||
                    ''
                );
                const area = cleanText(
                    address.suburb ||
                    address.neighbourhood ||
                    address.village ||
                    address.town ||
                    address.city_district ||
                    ''
                );
                const city = cleanText(address.city || address.town || address.village || address.county || '');
                const state = cleanText(address.state || '');
                const pincode = /^\d{6}$/.test(cleanText(address.postcode)) ? cleanText(address.postcode) : '';

                return {
                    placeId: String(item.place_id || ''),
                    name: cleanText(item.name || area || item.display_name),
                    formattedAddress: cleanText(item.display_name),
                    latitude,
                    longitude,
                    houseNumber: house,
                    street: street || area,
                    area,
                    city,
                    state,
                    pincode,
                    placeType: cleanText(item.type),
                };
            })
            .filter(Boolean);

        return res.status(200).json({
            success: true,
            results,
        });
    } catch (error) {
        const timedOut = error?.name === 'AbortError';
        return res.status(timedOut ? 504 : 502).json({
            success: false,
            errorCode: timedOut ? 'LOCATION_PROVIDER_TIMEOUT' : 'LOCATION_PROVIDER_ERROR',
            message: timedOut
                ? 'Location search timed out. Please try again.'
                : 'Location search is temporarily unavailable.',
        });
    } finally {
        clearTimeout(timeout);
    }
};
