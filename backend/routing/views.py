import logging

from rest_framework import status
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle

from .serializers import PlanRequestSerializer
from .services import geocoding
from .services.national import national_overview
from .services.planner import TripRequest, plan_trip
from .services.routing import RoutingError
from .services.weather import WeatherError

log = logging.getLogger(__name__)


class GeocodeThrottle(AnonRateThrottle):
    rate = "120/minute"  # autocomplete fires on typing


@api_view(["GET"])
def health(_request):
    return Response({"status": "ok"})


@api_view(["GET"])
@throttle_classes([GeocodeThrottle])
def geocode(request):
    q = request.query_params.get("q", "").strip()
    if len(q) < 2:
        return Response({"results": []})
    return Response({"results": geocoding.search(q)})


@api_view(["GET"])
@throttle_classes([GeocodeThrottle])
def national_weather(_request):
    try:
        return Response(national_overview())
    except WeatherError as exc:
        log.warning("National weather failed: %s", exc)
        return Response(
            {"detail": "Nationwide weather is temporarily unavailable."},
            status=status.HTTP_503_SERVICE_UNAVAILABLE,
        )


@api_view(["POST"])
def plan(request):
    ser = PlanRequestSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    d = ser.validated_data
    trip = TripRequest(
        origin=(d["origin"]["lat"], d["origin"]["lon"]),
        destination=(d["destination"]["lat"], d["destination"]["lon"]),
        origin_label=d["origin"]["label"],
        destination_label=d["destination"]["label"],
        departure=d["departure"],
        load_lb=d["load_lb"],
    )
    try:
        return Response(plan_trip(trip))
    except RoutingError as exc:
        log.warning("Routing failed: %s", exc)
        return Response({"detail": str(exc)}, status=status.HTTP_422_UNPROCESSABLE_ENTITY)
    except WeatherError as exc:
        log.warning("Weather failed: %s", exc)
        return Response(
            {"detail": "Weather service is unavailable, try again shortly."},
            status=status.HTTP_502_BAD_GATEWAY,
        )
