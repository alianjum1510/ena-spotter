from django.urls import include, path, re_path
from django.views.generic import TemplateView

urlpatterns = [
    path("api/", include("routing.urls")),
    # Everything else is the single-page React app (built into static_frontend/).
    re_path(r"^(?!api/|static/|assets/).*$", TemplateView.as_view(template_name="index.html")),
]
